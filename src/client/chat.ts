import { createElement } from "react";
import { SETTINGS_NAMESPACE } from "../core.js";

const SLOT = "conversation.chat.node";

interface SlotEntry {
	options: { key?: string; priority?: number };
	module?: string;
	locale?: string;
	component: unknown;
	inject?: unknown;
	store?: unknown;
	children?: unknown;
}

export interface ClientSlots {
	inject(name: string, callback: () => unknown): () => void;
	register(options: Record<string, unknown>, component: unknown): () => void;
	entries?(name: string): readonly SlotEntry[];
	subscribe?(name: string, listener: () => void): () => void;
}

interface ContextProps extends Record<string, unknown> {
	node?: { data?: { source?: { kind?: string; enhancedTail?: boolean } } };
}

/**
 * Wrap only DSH's default context renderer. A custom renderer may need its own
 * injected props, so leave the slot alone when another plugin also owns it.
 * 仅包装宿主的默认上下文组件。其他插件可能依赖专属参数，此时让出插槽。
 */
export function registerChatFilter(slots: ClientSlots): void {
	if (!slots.entries || !slots.subscribe) return;
	slots.inject(SLOT, () => {
		let original: SlotEntry | undefined;
		let remove: (() => void) | undefined;
		function FilteredContext(props: ContextProps) {
			const source = props.node?.data?.source;
			if (source?.kind === SETTINGS_NAMESPACE && source.enhancedTail === true) return null;
			return original ? createElement(original.component, props) : null;
		}

		// The slot may exist before Chat registers its renderer, or be reloaded while open.
		// 插槽声明可能早于聊天组件注册，运行中也可能发生热重载。
		const sync = () => {
			const rows = slots.entries!(SLOT).filter((entry) => entry.options.key === "context" && entry.component !== FilteredContext);
			const row = rows.length === 1 ? rows[0] : undefined;
			const compatible = row?.module === "@deepseek-ai/dsh-client-ui-chat" && row.locale === "chat"
				&& (row.options.priority ?? 0) === 0 && !row.inject && !row.store && !row.children;
			const next = compatible ? row : undefined;
			if (next === original) return;
			remove?.();
			original = next;
			remove = original
				? slots.register({ name: SLOT, key: "context", locale: "chat", priority: -1 }, FilteredContext)
				: undefined;
		};
		sync();
		const unsubscribe = slots.subscribe!(SLOT, sync);
		return () => {
			unsubscribe();
			remove?.();
		};
	});
}
