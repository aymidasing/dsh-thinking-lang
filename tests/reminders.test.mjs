import assert from "node:assert/strict";
import test from "node:test";
import client from "../client/client.raw.cjs";
import { apply, name } from "../lib/index.js";
import { normalizeSettings, reminderText, tailText } from "../lib/core.js";

const user = { source: { kind: "user" }, content: [{ type: "text", text: "Hello" }] };
const catalog = { source: { kind: "skill-catalog" }, content: [{ type: "text", text: "Skills" }] };
const time = { source: { kind: "time-context" }, content: [{ type: "text", text: "Time" }] };
const text = (message) => message.content[0].text;
const head = reminderText("zh-CN");
const tail = "下文请使用简体中文推理";

// Drive the public plugin entry with just the services used by the pre-step listener.
function fixture(config = {}) {
	const value = { language: "zh-CN", ...config };
	const settings = { describe: () => [{ ns: name, value }] };
	const listeners = new Map();
	const ctx = {
		inject: (_, register) => register(ctx),
		get: () => settings,
		systemPrompt: { section() {} },
		on(event, listener) {
			listeners.set(event, listener);
			return () => listeners.delete(event);
		}
	};
	apply(ctx);
	return async (step, messages, options = {}) => {
		const payload = {
			step,
			agent: { session: { id: options.session ?? "session" } },
			messages: options.inbox ?? messages,
			signal: options.signal ?? new AbortController().signal
		};
		const decision = { kind: options.kind ?? "enter", messages };
		return (await listeners.get("agent/pre-step")(payload, async () => decision)).messages;
	};
}

test("existing settings retain the timed catalogue reminder", async () => {
	assert.equal(normalizeSettings({}).enhancedMode, false);
	assert.equal(tailText("zh-TW"), "下文請使用繁體中文推理");
	assert.equal(tailText("en"), "Reason in English from here on");
	const run = fixture();
	const result = await run(1, [user, catalog, time]);
	assert.deepEqual(result.map(text), [head, "Hello", tail + "\n", "Time"]);
	assert.equal(result[2].content[1].text, "Skills");
	assert.deepEqual(await run(2, []), []);
	assert.deepEqual(await run(1, [user]), [user]);
	assert.deepEqual((await run(1, [user], { session: "other" })).map(text), [head, "Hello", tail]);
});

test("enhanced mode closes each step once, including tool continuations and turns inside the interval", async () => {
	const run = fixture({ enhancedMode: true });
	const result = await run(1, [user, catalog, time]);
	assert.deepEqual(result.map(text), [head, "Hello", "Skills", "Time", tail]);
	assert.equal(result.at(-1).source.kind, name);
	assert.equal(result[0].source.enhancedTail, undefined);
	assert.equal(result.at(-1).source.enhancedTail, true);
	assert.deepEqual((await run(2, [])).map(text), [tail]);
	assert.deepEqual((await run(3, [time])).map(text), ["Time", tail]);
	assert.deepEqual((await run(1, [user])).map(text), ["Hello", tail]);
});

// Model RC3's keyed slot and its deferred change notification, including late Chat registration.
function chatFixture() {
	const entries = [];
	const listeners = new Set();
	let dispose;
	const slots = {
		inject(slot, setup) {
			assert.equal(slot, "conversation.chat.node");
			dispose = setup();
		},
		register({ module, locale, ...options }, component) {
			const entry = { module, locale, options, component };
			entries.push(entry);
			return () => {
				const index = entries.indexOf(entry);
				if (index >= 0) entries.splice(index, 1);
			};
		},
		entries: () => entries,
		subscribe(slot, listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		}
	};
	client.apply({ slots, inject() {} });
	return {
		flush: () => listeners.forEach((listener) => listener()),
		add: (component, module = "@deepseek-ai/dsh-client-ui-chat") =>
			slots.register({ module, locale: "chat", key: "context" }, component),
		renderer: () => entries.find((entry) => entry.options.priority === -1)?.component,
		dispose: () => dispose(),
		entries
	};
}

test("Chat omits only tagged enhanced tails and delegates other rows with all props", async () => {
	const chat = chatFixture();
	const original = () => null;
	chat.add(original);
	chat.flush();
	const render = chat.renderer();
	const [opening, , enhanced] = await fixture({ enhancedMode: true })(1, [user]);
	const ordinary = (await fixture()(1, [user])).at(-1);
	assert.equal(text(ordinary), text(enhanced));
	assert.equal(render({ node: { data: enhanced } }), null);
	for (const language of ["en", "zh-TW"]) {
		const [message] = await fixture({ language, enhancedMode: true })(2, []);
		assert.equal(render({ node: { data: message } }), null);
	}
	for (const data of [opening, ordinary, catalog, time, { ...enhanced, source: { kind: "other", enhancedTail: true } }]) {
		const props = { node: { data }, t: (key) => key };
		const element = render(props);
		assert.equal(element.type, original);
		assert.equal(element.props.node, props.node);
		assert.equal(element.props.t, props.t);
	}
	chat.dispose();
	chat.flush();
	assert.deepEqual(chat.entries.map((entry) => entry.component), [original]);
});

test("Chat yields to third-party renderers and follows host reloads", () => {
	const chat = chatFixture();
	const remove = chat.add(() => null);
	chat.flush();
	chat.flush();
	assert.equal(chat.entries.length, 2);
	const removeOther = chat.add(() => null, "another-plugin");
	chat.flush();
	assert.equal(chat.renderer(), undefined);
	removeOther();
	chat.flush();
	assert.equal(typeof chat.renderer(), "function");
	remove();
	chat.flush();
	assert.equal(chat.entries.length, 0);
	const next = () => null;
	chat.add(next);
	chat.flush();
	assert.equal(chat.renderer()({}).type, next);
	chat.dispose();
	assert.doesNotThrow(() => client.apply({ slots: {}, inject() {} }));
});

test("both parent switches gate enhanced mode", async () => {
	const headOnly = fixture({ enhancedMode: true, extraInjection: false, reminderMinutes: 0 });
	assert.deepEqual((await headOnly(1, [user])).map(text), [head, "Hello"]);
	assert.deepEqual(await headOnly(2, []), []);
	const off = fixture({ enhancedMode: true, reminderMinutes: -1 });
	assert.deepEqual(await off(1, [user]), [user]);
	assert.deepEqual(await off(2, []), []);
});

test("a skipped or cancelled step cannot trigger a reminder or start the interval", async () => {
	const run = fixture({ enhancedMode: true });
	assert.deepEqual(await run(1, []), []);
	assert.deepEqual(await run(2, [], { inbox: [user] }), []);
	assert.deepEqual(await run(1, [user], { kind: "reject" }), [user]);
	assert.deepEqual(await run(1, [user], { signal: AbortSignal.abort() }), [user]);
	assert.deepEqual((await run(1, [user])).map(text), [head, "Hello", tail]);
});
