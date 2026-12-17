# dsh-thinking-lang 开发说明

面向维护者的实现细节。使用说明见 [README.md](README.md)。

---

## 提示词是怎么注入的

规则用**所选语言本身**书写（不是英文语言名），分两个位置注入——区别在**频率**：

| | `systemPrompt.section` | `agent/pre-step` 提醒 |
|---|---|---|
| 由谁生成 | [`sectionText`](src/core.ts) | [`reminderText` 和 `tailText`](src/core.ts) |
| 内容 | 完整规则句 | 前置提醒和可选的额外提醒 |
| 注入形态 | 系统提示词的一段 | 批次开头的一条插件消息，可在技能目录或批次末尾加一条额外提醒 |
| 频率 | 每步组装，文本变化时提交 | 前置提醒只在首步按间隔发送。增强模式下额外提醒每步发送 |
| 顺序 | `order: 1`，紧跟 persona | `prepend` 注册，晚于其它 pre-step 注入 |

### 实际注入的文本

文本由 [`src/core.ts`](src/core.ts) 的 `CATALOGUE` 提供，每种语言一份、**用该语言书写**：

| 语言 | section（规则句） | reminder（批次开头） | tail（额外提醒） |
|---|---|---|---|
| 简体中文 | 推理规则：思考、推理与规划一律使用简体中文。 | 注意：思考、推理与规划用简体中文，即使上文不是 | 下文请使用简体中文推理 |
| 繁體中文 | 推理規則：思考、推理與規劃一律使用繁體中文。 | 注意：思考、推理與規劃用繁體中文，即使上文不是 | 下文請使用繁體中文推理 |
| English | Reasoning rules: think, reason, and plan in English. | Note: think, reason, and plan in English, even if the text above is not | Reason in English from here on |

改文本改 `CATALOGUE`，再 `npm run build`。

section 的 `order: 1` 紧跟 persona。前置提醒作为一条插件消息插在批次最前。`agent/pre-step` 监听器在 `agent/created` 时重新 `prepend`，从而在其他监听器追加消息后处理完整批次。

### 独占系统提示词的预设

DSH 在组装系统提示词时，如果某个生效的 section 声明了 `complete: true`，就只保留这个 section，其他段包括 `app:tk-lang` 都会被覆盖。改变 `order` 无法保留这些段。DSH 0.3.0-rc.3 的 Chat 和 Minimal 预设使用了这一配置。插件尊重宿主的组装结果。

`agent/pre-step` 提醒仍可用。在这些预设下，关闭提醒会使新会话收不到语言指令。切换语言不会重置计时，已有会话要等到下一次提醒才会收到新语言指令。增强模式下，下一步就会使用新的 `tail`。

### 提醒间隔

存储字段是 `reminderMinutes`：

| 值 | 含义 |
|---|---|
| 负数 | 关闭所有提醒，包括增强模式（规范化后统一写成 `-1`） |
| `0` | 每轮首步都发前置提醒 |
| `1–1440` | 两次前置提醒之间的最小分钟数，默认 `30` |

宿主端由 [`reminderDelayMs`](src/core.ts) 换算；客户端在插件详情页的配置卡片里修改，两处读写同一份设置文档。

### 额外提醒注入

存储字段是 `extraInjection`（布尔，默认 `true`）。默认模式下，额外提醒跟随前置提醒发送。如果本批次包含 `skill-catalog`，插件把额外提醒加到目录正文之前。如果目录缺席，插件在批次末尾追加一条独立消息，并在会话日志中标记为插件来源。

### 增强模式

`enhancedMode` 默认值为 `false`，旧配置无需迁移。仅当 `reminderMinutes >= 0` 且 `extraInjection` 开启时，此项可用。上级开关停用时界面置灰，保留已保存的偏好。

开启后，每次进入模型步骤时，插件在本步消息末尾追加一条独立的 `tail`，跳过技能目录前缀。前置提醒仍使用原来的计时。消息归属于 `ay-dsh-tk-lang`，保留在会话记录里，用户原文和工具结果保持不变。

宿主仅为增强模式的收尾消息写入 `source.enhancedTail: true`。[聊天页过滤器](src/client/chat.ts) 在 `conversation.chat.node` 的 `context` 插槽中同时检查来源和标记，匹配时返回空节点，其余交给 DSH 原组件。它监听组件注册和卸载，遇到其他上下文渲染器时让出插槽。过滤器不按文本或当前开关猜测历史消息的用途，也不修改轨迹视图。

工具结果已由宿主写入会话，续步的收件箱和待追加消息都可能为空。这时仍需发送 `tail`。空首步、输入被其他监听器全部过滤的空批次、被拒绝或已取消的步骤都跳过。DSH 同一步内的请求重试复用已提交消息。

---

## 旧版 Token 开销与效果

下表使用旧版「思考」措辞和 DeepSeek V4 词表，不计特殊 token。新措辞和增强模式尚未重新测量。

| 语言 | section（每会话一次） | 前置提醒（每提醒轮次） | 额外提醒（每提醒轮次） |
|---|---|---|---|
| 简体中文 | 13 | 14 | 6 |
| 繁體中文 | 13 | 14 | 6 |
| English | 13 | 18 | 6 |

增强模式的额外提醒数量取决于模型步骤数。一轮内多次调用工具时，额外开销会随步骤数增加。

### 效果数据

2026-11-18 实测，prompt 固定为「英文开场 + 中文测试句结尾」：

| 做法 | 按所选语言思考 |
|---|---|
| 系统提示 + 前置提醒 | 约 30% |
| 再加额外提醒注入 | 约 70%（30 个样本 21 中） |

样本：单注入 10 个（3 中）；双注入 40 个（29 中）。同一配置重复跑波动在 7 个百分点以内。**注入提高概率，不保证结果**——用户消息首行就是所选语言时基本不受影响。

---

## ⚠️ 切换语言的缓存代价

DeepSeek 的上下文缓存自动生效、无需改代码，但它**只认从第 0 个 token 起完全相同的前缀**——官方原话：「只有当两个请求的前缀内容相同时（从第 0 个 token 开始相同），才算重复。**中间开始的重复不能被缓存命中**。」（[API 上线硬盘缓存](https://api-docs.deepseek.com/zh-cn/news/news0802/)）

切语言会改变 section 文本，影响范围取决于宿主如何处理 system prompt 更新：

- **支持 in-history 的模型**（DeepSeek 官方模型声明 `systemPromptUpdate: 'in-history'`）：新 system prompt 作为一条消息追加到历史尾部，旧前缀仍可命中；
- **其它模型**：宿主替换开头那条 system message，从那里往后的 Token 全部重算。

提醒随当前步的新消息批次追加，因此此前请求已有的前缀仍可复用。

差价是 **50 倍**（`deepseek-flash` 空闲时段：命中 0.02 元 / 百万 token，未命中 1 元 / 百万 token；高峰时段同样 50 倍。见[模型 & 价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)）。切换的代价仍是一次性的，从下一轮起恢复命中。

频繁切换语言可能降低缓存命中率。改变推理语言也可能影响智能体的最终回答，目前尚未实测这一影响。

---

## 构建与发版

```bash
npm install
npm run check     # 类型检查、构建、提醒行为测试
```

构建分两段：

1. `tsc -p tsconfig.json` 编译宿主端到 `lib/`；
2. tsdown 把客户端打成 **CommonJS** 到 `client/client.raw.cjs`，再由 [`scripts/wrap-client-bundle.mjs`](scripts/wrap-client-bundle.mjs) 套上 DSH 的 `__ModuleLoader__` 工厂外壳，输出 `client/client.js`。

选 CommonJS 是为了让产物天生就是 `require(...)` 形态——DSH 的客户端工厂只提供 `require`，若先打成 ESM 就还得事后用正则把导入语句改回来。

构建时使用 tsdown 支持的 Node 版本 `^22.18.0 || ^24.11.0 || >=26.0.0`。发布工作流使用 Node 24。插件运行时不依赖本机 Node。

打包前运行 `npm run check`。用 `npm pack` 生成 `dsh-thinking-lang-<version>.tgz`，再运行 `node scripts/verify-pack.mjs` 检查运行时文件。

发布时同步更新 `package.json` 和 `package-lock.json` 的版本号，把面向用户的更新说明写入 `docs/releases/v<version>.md`。提交并推送后，创建并推送 `v<version>` 标签。工作流会核对版本、构建、测试、校验、通过 OIDC 发布到 npm，并把版本包及固定名副本 `dsh-thinking-lang.tgz` 上传到 GitHub Release。缺少对应的文档时，工作流使用 GitHub 自动生成的说明。

## 从源码装（开发用）

```bash
npm install
npm run build
dsh plugin --profile desktop add "$PWD"
```

目录依赖在 profile 里以 Junction 指向本项目，改完源码只需重新 `npm run build`，不必重新打包安装。宿主端改动需要重新加载进程（重启或关开插件），客户端改动刷新页面即可。

> **不要用 `github:` 安装。** pnpm 11 会拦下依赖的构建脚本，而 `github:` 源要靠 `prepare` 才产出 `lib/` 与 `client/`，安装会停在 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`。npm 包与 [Release 附件](https://github.com/aymidasing/dsh-thinking-lang/releases/latest) 都是构建好的成品，不带 `prepack`/`prepare`，装它不会触发构建授权。

---

## 目录结构

| 路径 | 说明 |
|------|------|
| [`src/core.ts`](src/core.ts) | 语言目录、配置归一化、两份提示词生成。**纯函数，无宿主依赖**，客户端与宿主端共用。locale 解析走平台自带的 `Intl.Locale` |
| [`src/index.ts`](src/index.ts) | 宿主入口：Config schema、section 与 pre-step 提醒注册、语言解析（含操作系统语言探测） |
| [`src/client/index.ts`](src/client/index.ts) | 客户端入口：在 `settings.general.item` 插槽注册设置行，在 `plugins.bundle.config` 插槽注册配置卡片 |
| [`src/client/chat.ts`](src/client/chat.ts) | 在兼容的默认聊天页中隐藏带增强标记的收尾提醒 |
| [`src/client/panel.ts`](src/client/panel.ts) | 设置行与插件详情页配置卡片的控件、样式 |
| [`src/client/locales.ts`](src/client/locales.ts) | 界面文案（简 / 英） |
| [`cordis.patch.yml`](cordis.patch.yml) | bundle patch，登记宿主入口 |
| [`PROVENANCE.md`](PROVENANCE.md) | 设置行样式的来源记录，以及从 `app.asar` 读宿主源码的方法（维护用） |
| `lib/` · `client/` | 构建产物，**不入库**——由 [`package.json`](package.json) 的 `files` 白名单打进包，随 npm 包和 Release 附件一起发布 |
| [`.github/workflows/release.yml`](.github/workflows/release.yml) | tag 触发：构建、校验、发布到 npm、上传 Release 附件 |
| [`scripts/verify-pack.mjs`](scripts/verify-pack.mjs) | 校验附件里带着运行时要加载的文件（构建链的看门人） |
| [`assets/`](assets/) | README 用的截图；随 npm 包与 Release 附件一起发布 |

### 依赖面

| 类型 | 包 | 说明 |
|---|---|---|
| 运行时 | `@deepseek-ai/schemastery` | DSH 的设置 schema 格式，`export const Config` 必需 |
| 构建期 | `typescript` · `tsdown` · `@types/node` | 只在 `npm run build` 时用到 |
| 宿主提供 | `@deepseek-ai/dsh-client-ui-primitives` | 客户端用 `tryRequire` 按需取用；宿主没有时降级为原生控件 |

**不依赖任何 DSH 类型包。** 宿主上下文由 [`src/index.ts`](src/index.ts) 里的本地 `HostContext` 接口结构化描述，所以包里没有 `@deepseek-ai/cordis`（既不是 dependency 也不是 peerDependency）。

宿主端对包只暴露四个导出：`name`、`inject`、`Config`、`apply`——其余全部是模块内私有。

---

## `auto` 的标签解析细节

标签先被清洗成 BCP-47（`_`→`-`，去掉 `.UTF-8`、`@latin` 这类 POSIX 修饰），再交给平台自带的 `Intl.Locale` 拆成语言／文字／地区三段，**不手写标签文法**。查找从最具体到最一般：完整标签 → 带文字的 → 带地区的 → 裸主标签，所以 `en-GB` 会落到 `en`。

中文优先使用显式文字标签，只有标签省略文字时才调用 `maximize()` 根据 CLDR 数据推断。`Hant` 判为繁体，其余判为简体。`zh-Hant-CN`、`zh-TW`、`zh-HK` 和 `zh-MO` 会得到繁体，`zh-Hans-TW`、`zh` 和 `zh-SG` 会得到简体。

---

## 已知限制

- **section 的位置绑住宿主的分段表**：`order: 1` 取自 `@deepseek-ai/dsh-system-prompt` 的 `SECTION_ORDERS`（persona `0`、`PLAN_POLICY` `500`）。宿主若调整那张表，改 [`src/index.ts`](src/index.ts) 的 `SECTION_ORDER`。
- **设置行的位置绑住宿主语言项的 order**：宿主语言行注册在 `order: 0`（`@deepseek-ai/dsh-client-locale`），本插件用 `order: 1` 紧贴其后。宿主若调整，改 [`src/client/index.ts`](src/client/index.ts) 的 `ROW_ORDER` 即可。
- **配置页绑住宿主的 `plugins.bundle.config` 插槽**：插件详情页的配置卡片按包名注册；宿主若改插槽名或 key 规则，改 [`src/client/index.ts`](src/client/index.ts) 的 `PACKAGE_NAME` 与注册名。
- **只支持三种思考语言**：简体中文、繁體中文、English。要增删语言，改 [`src/core.ts`](src/core.ts) 的 `CATALOGUE`。
- **没有聊天命令**：切换语言只走设置页。如需 `/thinking-language`，可参照 `dsh-thinking-language` 的命令实现补上。
- **`auto` 依赖运行时能报出系统语言**：Linux/macOS 走环境变量，Windows 走 `Intl`。两者都拿不到时会静默落到界面语言，再不行才是 `zh-CN`。
- **插件 id 与设置命名空间**：两者都是 `ay-dsh-tk-lang`，占的是一套自有命名；包名 `dsh-thinking-lang` 与 `dsh-thinking-language` 这类仍然相似，注意区分。功能重复的插件同时装上时，设置页会各插一行、各自注入提示词。
- **预设可覆盖系统提示词**。参见[独占系统提示词的预设](#独占系统提示词的预设)。
- **`deepseek-1214` 对提示词中的语言要求遵循较差，插件效果不明显。** 旧版数据仅供参考。改变推理语言可能影响智能体的回答，尚未实测。若优先考虑阅读时的语言稳定性，推荐使用 [`@deepseek-ai/dsh-experimental-cot-translation-bundle`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.3/packages/experimental/cot-translation-bundle/README.zh.md) 翻译展开的思考内容。
