/**
 * Settings UI: the General row and the plugin's configuration card.
 * 设置界面：「通用」页的设置行，以及插件详情页的配置卡片。
 *
 * Both surfaces bind to the same host settings document, so a change in either
 * place is visible in the other. / 两个入口绑定同一份宿主设置文档，任一处修改
 * 另一处都会看到。
 *
 * The row owns no state of its own: it reads the document, subscribes to it, and
 * writes the fields back. / 控件不持有自己的状态：读取文档、订阅变化、回写字段。
 */
import { createElement as h, useEffect, useRef, useState } from "react";
import {
	AUTO,
	CATALOGUE,
	DEFAULTS,
	FIELD_ENHANCED,
	FIELD_EXTRA,
	FIELD_LANGUAGE,
	FIELD_REMINDER,
	MAX_REMINDER_MINUTES,
	REMINDER_EVERY_TURN,
	REMINDER_OFF,
	type ThinkingSettings,
	nativeNameFor,
	normalizeSettings
} from "../core.js";
import type { Dict } from "./locales.js";

/** The settings document handle the host hands to a client plugin. / 宿主交给客户端插件的设置文档句柄。 */
export interface SettingsDoc {
	getSnapshot(): { value?: unknown; revision?: number };
	subscribe(listener: () => void): () => void;
	set(field: string, value: unknown): Promise<boolean>;
}

/** UI primitives this plugin can use when the host provides them. / 宿主提供时本插件可用的 UI 原语。 */
export interface UiPrimitives {
	Menu?: unknown;
	SegmentedControl?: unknown;
	IconChevronDownOutlineRegular?: unknown;
	IconChevronDownOutline14?: unknown;
	[key: string]: unknown;
}

/** What both surfaces receive from their slot. / 两个界面从插槽收到的内容。 */
interface Binding {
	/** Live settings document for the plugin namespace. / 插件命名空间的实时设置文档。 */
	doc: SettingsDoc;
	/** Bound translator for the host locale namespace. / 绑定到宿主 locale 命名空间的翻译函数。 */
	t: (key: keyof Dict) => string;
}

/** Preset reminder intervals in minutes. / 预设提醒间隔（分钟）。 */
const PRESET_MINUTES = [10, 30, 60] as const;

/**
 * Read and normalize the current settings, falling back to defaults on refusal.
 * 读取并归一化当前设置；被拒绝时回退到默认值。
 */
function readSettings(doc: SettingsDoc): ThinkingSettings {
	try {
		return normalizeSettings(doc.getSnapshot()?.value);
	} catch {
		return DEFAULTS;
	}
}

/**
 * Show the result of the latest write for a field.
 * 显示该字段最近一次写入的结果。
 */
function useSettingWriter(doc: SettingsDoc, field: string) {
	const [failed, setFailed] = useState(false);
	const generation = useRef(0);
	useEffect(() => {
		setFailed(false);
		return () => {
			generation.current += 1;
		};
	}, [doc]);

	async function save(value: unknown): Promise<void> {
		const attempted = ++generation.current;
		setFailed(false);
		let accepted = false;
		try {
			accepted = await doc.set(field, value);
		} catch {
			// A transport failure leaves the last confirmed setting in the form.
			// 传输失败后，表单仍显示上一次已确认的设置。
		}
		if (attempted === generation.current) setFailed(!accepted);
	}
	return { failed, save };
}

function pickerWithError(control: unknown, failed: boolean, t: Binding["t"]): unknown {
	return h(
		"div",
		{ className: "dsh_desk_lang_field" },
		control,
		failed ? h("div", { className: "dsh_desk_lang_desc", role: "alert" }, t("saveError")) : null
	);
}

/** Subscribe one component to the document and re-read it on every revision. / 订阅设置文档，并在每次修订时重新读取。 */
function useSettings(doc: SettingsDoc): ThinkingSettings {
	const [settings, setSettings] = useState<ThinkingSettings>(() => readSettings(doc));
	useEffect(() => {
		const sync = (): void => setSettings(readSettings(doc));
		sync();
		return doc.subscribe(sync);
	}, [doc]);
	return settings;
}

/**
 * Build the language picker bound to the host's UI primitives.
 * 构建绑定到宿主 UI 原语的语言选择器。
 */
function createLanguagePicker(primitives: UiPrimitives | undefined) {
	const Menu = primitives?.Menu;
	const Chevron =
		primitives?.IconChevronDownOutlineRegular ??
		primitives?.IconChevronDownOutline14 ??
		primitives?.IconChevronDownOutlineMedium;

	return function LanguagePicker(props: Binding & { settings: ThinkingSettings }): unknown {
		const { doc, t, settings } = props;
		const [open, setOpen] = useState<boolean>(false);
		const { failed, save } = useSettingWriter(doc, FIELD_LANGUAGE);
		const items = [
			{ id: AUTO, label: t("autoLabel") },
			...CATALOGUE.map((language) => ({ id: language.tag, label: language.nativeName }))
		];
		const activeLabel =
			settings.language === AUTO ? t("autoLabel") : nativeNameFor(settings.language) ?? settings.language;
		const close = (): void => setOpen(false);
		const choose = (id: string): void => {
			void save(id);
			close();
		};
		const picker = h(
			"button",
			{
				type: "button",
				className: "dsh_desk_lang_picker",
				"aria-haspopup": "menu",
				"aria-expanded": open,
				onClick: (): void => setOpen((value: boolean) => !value)
			},
			activeLabel,
			Chevron === undefined ? null : h(Chevron, { className: "dsh_desk_lang_chevron" })
		);
		const control = Menu
			? h(Menu, {
					open,
					anchor: picker,
					items,
					selectedId: settings.language,
					align: "end",
					portal: true,
					onClose: close,
					onSelect: choose
				})
			: picker;
		return pickerWithError(control, failed, t);
	};
}

/** Map a stored minute count onto the picker id it should show. / 把存储的分钟数映射成选择器应显示的选项 id。 */
function derivedPreset(minutes: number): string {
	if (minutes < 0) return "off";
	if (minutes === REMINDER_EVERY_TURN) return "turn";
	const preset = PRESET_MINUTES.find((candidate) => candidate === minutes);
	return preset === undefined ? "custom" : String(preset);
}

/**
 * Build the reminder picker: presets, every turn, off, and a custom minute count.
 * 构建提醒选择器：预设、每轮、关闭，以及自定义分钟数。
 *
 * It uses the host Menu like the language picker, so the two controls match;
 * a native `<select>` renders its own list chrome and breaks the row style.
 * 与语言选择器一样使用宿主 Menu，两个控件因此外观一致；原生 `<select>` 的下拉列表
 * 自带浏览器样式，会破坏这一行。
 */
function createReminderPicker(primitives: UiPrimitives | undefined) {
	const Menu = primitives?.Menu;
	const Chevron =
		primitives?.IconChevronDownOutlineRegular ??
		primitives?.IconChevronDownOutline14 ??
		primitives?.IconChevronDownOutlineMedium;

	return function ReminderPicker(props: Binding & { settings: ThinkingSettings }): unknown {
		const { doc, t, settings } = props;
		const minutes = settings.reminderMinutes;
		const selected = derivedPreset(minutes);
		const current = minutes > 0 ? minutes : DEFAULTS.reminderMinutes;
		const [editingCustom, setEditingCustom] = useState(false);
		const [open, setOpen] = useState<boolean>(false);
		const [draft, setDraft] = useState<string>(String(current));
		const { failed, save } = useSettingWriter(doc, FIELD_REMINDER);

		useEffect(() => {
			setDraft(String(current));
			setEditingCustom(false);
		}, [current, doc, minutes]);

		const labelOf = (id: string): string => {
			if (id === "off") return t("reminderOff");
			if (id === "turn") return t("reminderTurn");
			if (id === "custom") return t("reminderCustom");
			return `${id} ${t("reminderUnit")}`;
		};

		const items = ["off", "turn", ...PRESET_MINUTES.map(String), "custom"].map((id) => ({
			id,
			label: labelOf(id)
		}));

		const choose = (id: string): void => {
			setOpen(false);
			setDraft(String(current));
			setEditingCustom(id === "custom");
			if (id === "custom") return;
			const value = id === "off" ? REMINDER_OFF : id === "turn" ? REMINDER_EVERY_TURN : Number(id);
			void save(value);
		};

		const commit = (): void => {
			const parsed = Math.round(Number(draft));
			if (!Number.isFinite(parsed) || draft.trim() === "") {
				setDraft(String(current));
				return;
			}
			const clamped = Math.min(MAX_REMINDER_MINUTES, Math.max(1, parsed));
			setDraft(String(clamped));
			if (clamped === minutes) setEditingCustom(false);
			void save(clamped);
		};

		const picker = h(
			"button",
			{
				type: "button",
				className: "dsh_desk_lang_picker",
				"aria-haspopup": "menu",
				"aria-expanded": open,
				onClick: (): void => setOpen((value: boolean) => !value)
			},
			labelOf(selected),
			Chevron === undefined ? null : h(Chevron, { className: "dsh_desk_lang_chevron" })
		);

		const control = Menu
			? h(Menu, {
					open,
					anchor: picker,
					items,
					selectedId: selected,
					align: "end",
					portal: true,
					onClose: (): void => setOpen(false),
					onSelect: choose
				})
			: picker;

		if (!editingCustom && selected !== "custom") return pickerWithError(control, failed, t);
		const editor = h(
			"div",
			{ className: "dsh_desk_lang_control" },
			control,
			h("input", {
				type: "number",
				className: "dsh_desk_lang_input",
				min: 1,
				max: MAX_REMINDER_MINUTES,
				"aria-label": t("reminderHeading"),
				placeholder: String(current),
				value: draft,
				onChange: (event: { currentTarget: { value: string } }): void => setDraft(event.currentTarget.value),
				onBlur: commit,
				onKeyDown: (event: { key: string; currentTarget: HTMLInputElement; preventDefault(): void }): void => {
					if (event.key === "Enter") {
						event.preventDefault();
						event.currentTarget.blur();
					}
				}
			}),
			h("span", { className: "dsh_desk_lang_hint" }, t("reminderCustomHint"))
		);
		return pickerWithError(editor, failed, t);
	};
}

/**
 * Both toggles use the host segmented control and fall back to a Menu.
 * 两个开关共用宿主的分段控件，旧版宿主回退到菜单。
 */
function createTogglePicker(primitives: UiPrimitives | undefined) {
	const Menu = primitives?.Menu;
	const Segmented = primitives?.SegmentedControl;
	const Chevron =
		primitives?.IconChevronDownOutlineRegular ??
		primitives?.IconChevronDownOutline14 ??
		primitives?.IconChevronDownOutlineMedium;

	return function TogglePicker(props: Binding & {
		settings: ThinkingSettings;
		field: typeof FIELD_EXTRA | typeof FIELD_ENHANCED;
		disabled: boolean;
	}): unknown {
		const { doc, t, settings, field, disabled } = props;
		const extra = field === FIELD_EXTRA;
		const selected = settings[field] ? "on" : "off";
		const title = t(extra ? "extraHeading" : "enhancedHeading");
		const [open, setOpen] = useState<boolean>(false);
		const { failed, save } = useSettingWriter(doc, field);
		const choose = (id: string): void => {
			if (!disabled) void save(id === "on");
		};

		if (Segmented !== undefined) {
			return pickerWithError(
				h(Segmented, {
					id: extra ? "dsh-thinking-lang-extra" : "dsh-thinking-lang-enhanced",
					label: title,
					value: selected,
					disabled,
					options: [
						{ value: "on", label: t("toggleOn") },
						{ value: "off", label: t("toggleOff") }
					],
					onChange: choose
				}),
				failed,
				t
			);
		}

		const items = [
			{ id: "on", label: t("toggleOn") },
			{ id: "off", label: t("toggleOff") }
		];
		const close = (): void => setOpen(false);
		const pick = (id: string): void => {
			choose(id);
			close();
		};
		const picker = h(
			"button",
			{
				type: "button",
				className: "dsh_desk_lang_picker",
				"aria-haspopup": "menu",
				"aria-expanded": open,
				"aria-label": title,
				disabled,
				onClick: (): void => setOpen((value: boolean) => !value)
			},
			settings[field] ? t("toggleOn") : t("toggleOff"),
			Chevron === undefined ? null : h(Chevron, { className: "dsh_desk_lang_chevron" })
		);
		const control = Menu
			? h(Menu, {
					open: open && !disabled,
					anchor: picker,
					items,
					selectedId: selected,
					align: "end",
					portal: true,
					onClose: close,
					onSelect: pick
				})
			: picker;
		return pickerWithError(control, failed, t);
	};
}

/**
 * Build the General settings row: heading, description and the language picker.
 * 构建「通用」设置行：标题、说明与语言选择器。
 */
export function createRow(primitives: UiPrimitives | undefined): (props: Binding) => unknown {
	const LanguagePicker = createLanguagePicker(primitives);
	return function ThinkingLanguageRow(props: Binding): unknown {
		const settings = useSettings(props.doc);
		return h(
			"div",
			{ className: "dsh_desk_lang_row" },
			h(
				"div",
				{ className: "dsh_desk_lang_text" },
				h("div", { className: "dsh_desk_lang_title" }, props.t("heading")),
				h("div", { className: "dsh_desk_lang_desc" }, props.t("description"))
			),
			h(LanguagePicker, { doc: props.doc, t: props.t, settings })
		);
	};
}

/**
 * Build the plugin configuration card: language and reminder interval.
 * 构建插件配置卡片：思考语言与提醒间隔。
 *
 * The host renders this inside the plugin's detail page; `view: 'summary'` is the
 * one-line form a card may ask for, which this plugin leaves empty.
 * 宿主把它渲染在插件详情页里；`view: 'summary'` 是卡片可能请求的单行形式，本插件
 * 留空。
 */
export function createConfigCard(primitives: UiPrimitives | undefined): (props: Binding & { view?: string }) => unknown {
	const LanguagePicker = createLanguagePicker(primitives);
	const ReminderPicker = createReminderPicker(primitives);
	const TogglePicker = createTogglePicker(primitives);
	return function ThinkingLanguageCard(props: Binding & { view?: string }): unknown {
		const settings = useSettings(props.doc);
		if (props.view === "summary") return null;
		const binding = { doc: props.doc, t: props.t, settings };
		const reminderOff = settings.reminderMinutes < 0;
		const toggleRow = (field: typeof FIELD_EXTRA | typeof FIELD_ENHANCED, disabled: boolean) => {
			const extra = field === FIELD_EXTRA;
			return h(
				"div",
				{ className: disabled ? "dsh_desk_lang_row dsh_desk_lang_row_disabled" : "dsh_desk_lang_row" },
				h(
					"div",
					{ className: "dsh_desk_lang_text" },
					h("div", { className: "dsh_desk_lang_title" }, props.t(extra ? "extraHeading" : "enhancedHeading")),
					h("div", { className: "dsh_desk_lang_desc" }, props.t(extra ? "extraDescription" : "enhancedDescription"))
				),
				h(TogglePicker, { ...binding, field, disabled })
			);
		};
		return h(
			"div",
			null,
			h(
				"div",
				{ className: "dsh_desk_lang_row" },
				h(
					"div",
					{ className: "dsh_desk_lang_text" },
					h("div", { className: "dsh_desk_lang_title" }, props.t("heading")),
					h("div", { className: "dsh_desk_lang_desc" }, props.t("description"))
				),
				h(LanguagePicker, binding)
			),
			h(
				"div",
				{ className: "dsh_desk_lang_row" },
				h(
					"div",
					{ className: "dsh_desk_lang_text" },
					h("div", { className: "dsh_desk_lang_title" }, props.t("reminderHeading")),
					h("div", { className: "dsh_desk_lang_desc" }, props.t("reminderDescription"))
				),
				h(ReminderPicker, binding)
			),
			toggleRow(FIELD_EXTRA, reminderOff),
			toggleRow(FIELD_ENHANCED, reminderOff || !settings.extraInjection)
		);
	};
}

// Declaration order follows the host's own PreferenceRow verbatim —
// packages/client/ui-chat/src/client/settings/PreferenceRow.module.css, MIT,
// Copyright (c) 2026 DeepSeek — because that is the row this one sits beside.
// Class names differ (the host's are CSS-Modules hashes) and the picker carries a
// trailing `flex:none` the host does not need. The form adds styles for its own controls.
// 声明顺序逐字照宿主自己的 PreferenceRow——因为那就是本行紧邻的邻居。类名不同，
// 选择器末尾多一个宿主不需要的 `flex:none`。表单还定义了自身控件的样式。
const rowCss = [
	".dsh_desk_lang_row{border-bottom:.5px solid var(--dsw-alias-border-l2);align-items:center;gap:8px;padding:16px 0;display:flex}",
	".dsh_desk_lang_row_disabled{opacity:.45;pointer-events:none}",
	".dsh_desk_lang_text{flex-direction:column;flex:1;gap:4px;min-width:0;padding-right:48px;display:flex}",
	".dsh_desk_lang_title{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:400;line-height:22px}",
	".dsh_desk_lang_desc{color:var(--dsw-alias-label-tertiary);font-size:12px;font-weight:400;line-height:18px}",
	".dsh_desk_lang_picker{border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);height:36px;font:inherit;color:var(--dsw-alias-label-primary);cursor:pointer;border:none;align-items:center;gap:12px;padding:0 14px;font-size:14px;line-height:22px;display:inline-flex;flex:none}",
	".dsh_desk_lang_picker:hover{background:var(--dsw-alias-interactive-bg-hover)}",
	".dsh_desk_lang_chevron{flex:none}",
	".dsh_desk_lang_field{display:flex;flex-direction:column;align-items:flex-end;gap:4px}",
	".dsh_desk_lang_control{align-items:center;gap:8px;display:flex;flex:none}",
	".dsh_desk_lang_input{border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);height:36px;width:88px;font:inherit;color:var(--dsw-alias-label-primary);border:none;padding:0 12px;font-size:14px}",
	".dsh_desk_lang_hint{color:var(--dsw-alias-label-tertiary);font-size:12px;white-space:nowrap}"
].join("\n");

/** Marks the injected stylesheet, so a second mount can detect the first. / 标记已注入的样式表，使第二次挂载能发现第一次。 */
const STYLE_MARKER = "dsh-thinking-lang";

/**
 * Inject the settings stylesheet once per document, replacing a stale one.
 * 每份文档只注入一次设置样式表，已过期的那张会被替换。
 */
export function mountRowStyles(): void {
	if (typeof document === "undefined") return;
	const existing = document.head.querySelector<HTMLStyleElement>(`style[data-plugin=${JSON.stringify(STYLE_MARKER)}]`);
	if (existing !== null) {
		if (existing.textContent === rowCss) return;
		existing.remove();
	}
	const style = document.createElement("style");
	style.dataset.plugin = STYLE_MARKER;
	style.dataset.pluginCss = `${STYLE_MARKER}/row.css`;
	style.textContent = rowCss;
	document.head.append(style);
}
