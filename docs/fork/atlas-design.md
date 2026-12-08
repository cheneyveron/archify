# Atlas 阶段一：节点与连线的阅读文档

> 阶段二（侧面、跨图身份、atlas 清单）见本文后半部分「Atlas 阶段二」。

本文件属于 fork（cheneyveron/archify，分支 `atlas`），上游 tt-a1i/archify 没有这些能力。
目标：让架构图成为文档的骨架和入口，正文按节点/连线切成独立 markdown 小文件，生成时内嵌进页面，
读者点开节点或连线就能在侧栏完整阅读。

## 1. 作者侧约定

### 字段（仅 `architecture`）

| 字段 | 位置 | 约束 |
| --- | --- | --- |
| `body` | `components[]`、`connections[]` | markdown 路径字符串；或数组（最多 12 段），每段 `{ "title"?: string(1–80), "path": string }`，按顺序显示 |
| `explanation` | `connections[]`（新增） | 纯文本 1–1200 字，与 component 的同名字段一致 |
| `sources` | `components[]`、`connections[]`（新增） | 共享的 sourceReference 形状，上限从 3 放宽到 **8**（新 `$defs/sourceReferencesWide`，其它图类型仍是 3） |

- 带 `body` / `explanation` / `sources` 的 connection 必须有唯一 `id`，否则 `reader-docs/missing-id`。
  与上游 payload 要求 `id` 的做法一致：Viewer 按 id 找文档，不用位置键（作者调换连线顺序不会错位）。
- connection 的 `sources` 和 component 一样需要 `meta.repository` + `--repo-root`，走同一套 Git 核对；
  失败诊断的 `subject.path` 指向 `/connections/<i>/sources/<j>`，并带 `relationshipId`。

### 路径规则

- POSIX 相对路径，相对**该 JSON 文件所在目录**；正斜杠；不允许绝对路径、盘符、`\`、`.` / `..` 段；
  扩展名 `.md` / `.markdown`；UTF-8；单文件 ≤ 512 KiB，单图合计 ≤ 8 MiB。
- 文件必须存在，且 realpath 必须仍在 JSON 目录树内（符号链接跳出也拒绝）。
- 两层校验：schema（`$defs/readerBodyPath` 正则，挡住 `../`、绝对路径、非 md）+ 运行时
  （存在性、realpath 越界、目录、大小、编码）。
- 错误码（风格同现有 `payload/missing-id`、`repository-evidence/*`）：
  `reader-docs/body-file-missing`、`reader-docs/body-path-escape`、`reader-docs/body-path-invalid`、
  `reader-docs/body-not-file`、`reader-docs/body-too-large`、`reader-docs/body-encoding`、
  `reader-docs/unknown-link-target`、`reader-docs/missing-id`。所有问题一次性收集后抛出。

### Markdown 子集

标题（`#` → 页面里的 `h3`，依次下移，封顶 `h6`，因为抽屉标题是 `h2`）、段落、嵌套无序/有序列表、
任务列表标记、GFM 表格（含对齐）、围栏代码块（等宽、横向滚动、`language-*` class）、引用块、分隔线、
行内代码、`**粗体**`、`*斜体*`、`~~删除线~~`、链接、`<https://…>` 自动链接、行尾两空格或 `\` 硬换行。
图片只显示 alt 文本（`[alt]`），从不加载。原始 HTML 一律转义成文本。

### 链接语法

| 写法 | 行为 |
| --- | --- |
| `[文字](https://…)` / `http://…` | 新标签打开，`rel="noopener noreferrer"`、`referrerpolicy="no-referrer"`；带用户名/密码的 URL 视为不支持 |
| `[文字](#node:<component-id>)` | 关闭抽屉，聚焦同图该节点（等同点击节点：Passport 打开、镜头带邻居框选） |
| `[文字](#relation:<connection-id>)` | 关闭抽屉，钉住该连线并打开连线卡片 |
| 其它任何目标（相对文件、`#anchor`、`mailto:`、`javascript:`、`data:` …） | 渲染为无 href 的 `<span class="atlas-md-inert-link">`，不会产生坏链接 |

`#node:` / `#relation:` 指向不存在的 id 时构建失败（`reader-docs/unknown-link-target`）。

## 2. Viewer 行为

- **节点**：Passport（Semantic Passport）在已核对源码区下方多出「阅读全文 →」按钮（仅当该节点有 `body`）。
- **连线**：沿用上游 Direct Relationship Pin —— 连线本来就有命中层（`relationship-hit-target`），
  点击后 `inspectRelationship` 打开源节点的 Passport 并钉住连线。本阶段没有另起点击机制，
  只是在钉住状态下往同一张 Passport 加一个「Relationship」区块：`A → B`、label、`explanation`、
  已核对的 `sources`，有 `body` 时同样给「阅读全文」。钉住但没有任何文档的连线不显示该区块。
- **阅读抽屉**：右侧固定面板，宽 `min(42rem, 48vw)`；≤760px 时全宽；`z-index` 高于工具栏。
  多段 `body` 显示为多个 section，顶部有章节跳转按钮。长文在抽屉内部滚动；表格和代码块各自横向滚动，
  页面本身不会横向溢出（375px 宽实测 `scrollWidth == 375`）。
- **关闭**：Esc（在 window capture 阶段拦截，只关抽屉，不会同时关掉 Passport 或解除连线钉住）、
  关闭按钮。关闭后焦点回到「阅读全文」按钮。
- 抽屉内的点击/按键在 window capture 阶段 `stopPropagation`，所以：在抽屉里阅读不会被 Passport 的
  “外部点击即关闭”逻辑当成外部点击；阅读时键盘快捷键（`f`、`+`、`?` …）不会误触发。原生链接默认行为不受影响。
- 深浅色：全部颜色取自模板现有 CSS 变量（`--toolbar-menu-bg`、`--text`、`--frontend-stroke` 等），
  跟随主题和 visual preset 切换。
- 打印：抽屉与 Passport 区块 `display:none`。
- **canonical 导出不受影响**：正文 HTML 只存在于 SVG 之外的 JSON 块和抽屉 DOM 中，SVG/PNG 导出
  只克隆 SVG，不会带上它们（测试断言 SVG 内不含正文文本）。
- 8 条 sources：在注入了 add-on 的页面里，Passport 的源码列表限高 `min(11rem, 30vh)` 并内部滚动，
  卡片不会被撑坏。上游对“3 条”没有硬性排版依赖（源码列表是 grid，逐条追加），只是会变长，所以只加了限高。
  只要图里任意 component/connection 的 sources 超过 3 条，即使没有 body，也会注入 add-on（为了这条限高）。

## 3. 构建流水线与内部模块

```
loadDiagram (renderers/shared/cli.mjs)
  ├─ validateSchema                     ← schema：body/explanation/sources(≤8)
  ├─ validateCrossCollectionContracts
  ├─ validateReaderIdentity             ← fork：带文档的 connection 必须有 id
  ├─ verifyRepositoryEvidence           ← fork 扩展：也核对 connections[].sources
  └─ loadReaderDocuments                ← fork：读 md、校验路径、渲染为安全 HTML
renderDiagramHtml
  ├─ applyTemplate                      ← 上游，原样
  └─ injectReaderAddon                  ← fork：仅当有文档时注入 <style>/JSON/抽屉/<script>
```

| 文件 | 作用 |
| --- | --- |
| `archify/renderers/shared/atlas/markdown.mjs` | 零依赖 markdown 子集 → 已转义 HTML；`classifyLink()` 链接白名单 |
| `archify/renderers/shared/atlas/document-bodies.mjs` | 路径规则、读文件、诊断、`loadReaderDocuments(diagramType, diagram, {baseDir})`、`readerBaseDirectory()`；越界判断用上游 `path-semantics.mjs` 的 `containedBy()` |
| `archify/renderers/shared/atlas/reader-addon.mjs` | 把 add-on 注入成品 HTML；内置 en / zh-CN / zh-TW 文案 |
| `archify/assets/atlas-reader.css` / `atlas-reader.js` | Viewer 端样式与脚本（ES5 经典脚本，和模板其余部分同风格） |
| `test/atlas-reader-documents.test.mjs` | 校验失败、构建产物含正文、XSS、快照路径、connection sources 核对 |
| `archify/examples/atlas-reader.architecture.json` + `archify/examples/atlas-reader/*.md` | 示例 |

设计取舍：

- **为什么自己写 markdown 渲染器**：`archify/explainer/` 只有一个刻意受限的行内语法（`inline.mjs`，
  不支持表格/代码块/列表，遇到不支持的块直接报错），`vendor/pele` 是图表渲染（Obsidian Pele），不是 markdown。
  渲染器必须零安装（skill 运行时不带 node_modules），所以写了一个约 400 行的子集解析器，
  安全性靠“所有字符都经 `escapeHtml`、只白名单生成 `<a>`”保证，而不是事后 sanitize。
- **为什么在构建时渲染、运行时 `innerHTML`**：HTML 由我们自己的渲染器在构建时生成并转义，
  以 `<` 形式放在 `application/json` 块里，不可能闭合 `<script>`；运行时只把这段受信 HTML 放进抽屉。
  页面不引入任何 CDN 或解析器，离线可开。
- **为什么不改上游模板（`viewer/` → `archify/assets/template.html`）**：add-on 以注入方式附加在
  `</head>` 和 `</body>` 前，只在图里真的写了文档时出现。好处：(1) 不带新字段的旧 JSON 产物**逐字节不变**
  （golden 58 项全过，无需重生成任何示例）；(2) 与上游合并时不会和生成的 16k 行模板冲突。
  代价：add-on 依赖上游的少量公开接口和 DOM id（见第 4 节），上游改名时需要跟着改。
- **快照路径问题**：`validate` / `deliver`（以及调用它的 `finalize`、`preview`）会把 JSON 复制到临时目录再渲染，
  相对路径会失效。解决：这几个命令给渲染子进程传 `ARCHIFY_DOCUMENT_BASE=<原 JSON 目录>`，
  `readerBaseDirectory()` 优先用它；直接 `render` 或直接跑渲染器时用输入文件所在目录。

## 4. 与上游的差异点清单（合并上游时逐项检查）

改动的上游文件（都是增量、带 `Fork (atlas…)` 注释）：

1. `archify/schemas/common.schema.json`：新增 `$defs/sourceReferencesWide`、`readerBodyPath`、`readerBody`。
2. `archify/schemas/architecture.schema.json`：component 的 `sources` 改引 `sourceReferencesWide` 并加 `body`；
   connection 加 `explanation`、`sources`、`body`。
3. `archify/renderers/shared/generated-validators.mjs`：由 `node archify/scripts/generate-validators.mjs` 重新生成
   （合并上游后若 schema 冲突，解决 schema 后重新生成即可，不要手改）。
4. `archify/renderers/shared/cli.mjs`：`loadDiagram` 增加 `validateReaderIdentity` 与 `loadReaderDocuments`，
   返回值多 `readerDocuments`；`renderDiagramHtml` 多一个可选参数并在末尾 `injectReaderAddon`。
5. `archify/renderers/architecture/render-architecture.mjs`：把 `readerDocuments` 传给 `writeDiagram`。
6. `archify/renderers/shared/repository-evidence.mjs`：证据条目扩展到 architecture connections；
   输出在有 connection 证据时多一个 `relationships` 字段（无则输出与上游一致）。
7. `archify/bin/cli/artifact-commands.mjs`（validate）、`archify/bin/cli/delivery-command.mjs`（deliver）、
   `archify/bin/preview.mjs`：渲染子进程环境加一行 `ARCHIFY_DOCUMENT_BASE`（内联，不 import fork 模块，因为上游有测试只复制最小 CLI 模块集合）。
8. `archify/delta/architecture-delta.mjs`：compare 的字段归类加入 component `body`（semantic）与
   connection `explanation` / `body` / `sources`（semantic，避免改变 connection 回执的 summary 形状）；
   `test/architecture-delta.test.mjs` 的“每个 schema 字段都被归类”用例同步加了这些字段。
   `test/repository-evidence.test.mjs`、`test/repository-evidence-types.test.mjs` 里断言 architecture 上限为 3 的用例改为 8（其它类型仍断言 3）。
9. 文档：`archify/references/authoring-contract.md`（新节 “Reader documents (fork)”，只更新了英文主版本；
   仓库里该文件没有其它语言版本）、`archify/references/viewer-runtime.md`（一条）、`archify/schemas/README.md`（一句）。

add-on 依赖的上游 Viewer 接口（上游改动时需同步 `archify/assets/atlas-reader.js`）：

- 全局 `Archify.focus`：`active()`、`relationship()`、`set(id, {toggle:false})`、
  `inspectRelationshipById(id, {toggle:false})`、`reposition()`；`Archify.view.reveal(ids, opts)`。
- DOM：`#focus-chip`（`hidden` 属性）、`#focus-evidence`（插入锚点，退化用 `#focus-summary`）、`#focus-id`、
  `.diagram-container svg` 的 `data-relationship-pin-active` / `data-focus-active` 属性、节点的 `data-node-label`、
  `#archify-source-evidence-data` JSON（读 `relationships`）。
- 复用的 CSS 类：`semantic-passport-evidence*`、`semantic-passport-source`（连线源码与节点源码同样式）。

没改的：`viewer/` 源码与 `archify/assets/template.html`、所有其它图类型、website/、community/、发布身份。

## 5. 已知不足

- 仅 `architecture` 支持；其它图类型的 schema 不接受这些字段。
- ~~`architecture compare`（delta）在 staging 里渲染 base/head 快照，没有传 `ARCHIFY_DOCUMENT_BASE`，
  带 `body` 的图做 compare 会报 `reader-docs/body-file-missing`。~~ 阶段二已修（base/head 各自用自己 JSON 的目录）。
- delivery/finalize 回执只绑定 JSON 本身的哈希，不绑定 md 文件；md 变化不会让旧回执失效（但重新 finalize 会重新读）。
  `deliver` 的“输出不能覆盖输入”保护也没有把 md 文件纳入。
- markdown 是子集：不支持 setext 标题（`===`/`---` 下划线式）、引用式链接 `[a][ref]`、脚注、HTML 实体解码、
  表格单元格内换行；列表缩进按 2 空格/内容列判断，极端缩进可能与 CommonMark 不同。
- 抽屉文案只内置 en / zh-CN / zh-TW，其它 locale 回落英文；未接入 `meta.translations`。
- 节点 Explain（上游的 explanation 浮层）与「阅读全文」是两个入口，未合并。
- 抽屉打开时覆盖右侧画布；点正文里的节点链接会先关闭抽屉再聚焦。

## 6. 留给第二阶段（侧面 / atlas、跨图连接）的接口

- `loadReaderDocuments(diagramType, diagram, { baseDir })` 与 `readBodyFile()` 不依赖 CLI 状态，
  可对 atlas 里的每张图分别调用，各自以图 JSON 目录为 `baseDir`；结果是纯 JSON，可按图 id 合并。
- 运行时数据契约（`#archify-atlas-reader-data`）：
  `{ schemaVersion: 1, nodes: { <id>: { bodies: [{ title?, path, html }] } }, relationships: { <id>: { from, to, label?, explanation?, bodies? } }, labels }`。
  第二阶段可以在外层加 `diagrams: { <diagramId>: <同结构> }` 并升 `schemaVersion: 2`。
- 链接分类集中在 `classifyLink()`：跨图链接建议扩展为 `#node:<diagram>/<id>`（或沿用 explainer 的
  `node:<diagram>.<id>` 写法），只需在这里加一个 kind，并在 `loadReaderDocuments` 的未知目标校验里接上 atlas 的 id 表。
- Viewer 端已暴露 `Archify.atlasReader`：`open()`、`close()`、`isOpen()`、`current()`、`documents()`，
  抽屉 DOM（`#atlas-reader*`）与 Passport 区块（`#atlas-passport*`）都是独立 id，可被多图页面复用。
- `injectReaderAddon(html, { documents, locale, force })` 只依赖 `</head>`/`</body>`，可用于 atlas 的外壳页面。

---

# Atlas 阶段二：侧面与跨图身份

目标：项目知识按相互独立的**侧面（facet）**各画一张（或一组可下钻的）图，侧面之间用纵向关系串起来；
同一个东西在不同图里用同一个全局 id，读者点一个节点就能看到、并一键跳到它在别的侧面的样子，跳过去保持选中。
侧面的数量和名字由清单声明，不写死。

## 7. 清单（`*.atlas.json`，`archify/schemas/atlas.schema.json`）

```json
{
  "schema_version": 1,
  "kind": "atlas",
  "meta": { "title": "客服聊天", "locale": "zh-CN", "out_dir": "build" },
  "facets": [
    { "id": "design", "label": "设计", "entry": "design/capabilities.architecture.json" },
    { "id": "impl", "label": "实现", "entry": "impl/services.architecture.json",
      "diagrams": ["impl/chat-internals.architecture.json"] },
    { "id": "deploy", "label": "部署", "entry": "deploy/cluster.architecture.json" }
  ],
  "relation_kinds": [
    { "id": "realizes", "label": "实现", "inverse_label": "由以下实现" },
    { "id": "runs_on", "label": "部署于", "inverse_label": "承载" }
  ],
  "relations": [
    { "from": "chat-service", "to": "cap-conversation", "kind": "realizes" },
    { "from": "chat-service", "to": "chat-pod", "kind": "runs_on" }
  ],
  "orphan_ignore": ["README.md", "drafts/"]
}
```

| 字段 | 约定 |
| --- | --- |
| `meta` | `title` 必填；`subtitle`、`locale`（index 页 `lang`；页面 UI 文案跟随各图自己的 `meta.locale`）、`out_dir`（相对清单的默认输出目录，`--out-dir` 优先） |
| `facets[]` | 有序，1–12 个。`id`（同 diagram id 规则）、`label`（≤40）、`description?`（切换控件的 title 提示）、`entry`（必填）、`diagrams?`（同侧面的其它图，≤64）。入口总是该侧面的第一张图 |
| 图路径 | POSIX 相对清单，必须 `*.architecture.json`，不能有 `.`/`..` 段、绝对路径、`\`；realpath 必须在清单目录树内。一张图只能属于一个侧面 |
| `relation_kinds[]` | `{id, label, inverse_label}`：`label` 显示在 `from` 实体的卡片上（「实现」），`inverse_label` 显示在 `to` 实体上（「由以下实现」）。顺序即卡片里的分组顺序 |
| `relations[]` | `{from, to, kind, note?}`，`from`/`to` 是 entity，`note` 显示为链接的悬停提示 |
| `orphan_ignore` | 孤儿正文检查跳过的文件（精确路径）或目录（以 `/` 结尾的前缀） |

**图 id 与页面名**：每张图的 atlas id = 其 `meta.output` 的文件名去掉 `.html`（`impl-services.html` → `impl-services`），
输出页面就叫这个名字。这样上游已有的 `drilldowns` / `href` / `meta.parentHref`（都是同目录 html 文件名）在 atlas 里原样可用。
要求文件名形如 `^[A-Za-z0-9][A-Za-z0-9._-]*\.html$`，全 atlas 唯一（大小写不敏感）；`index.html` 只允许第一个侧面的入口使用，
否则 build 生成一个 `index.html` 跳转页（保留 `?query` 与 `#hash`）。

**正文目录**：阶段一规定 body 只能在图 JSON 的目录树内，所以推荐每个侧面一个目录、正文放在该目录下
（`design/capabilities.architecture.json` + `design/docs/*.md`）。示例即如此。

## 8. 全局身份 `entity`

- architecture 的 component 新增可选 `entity`（`common.schema.json#/$defs/atlasEntity`：`^[A-Za-z][A-Za-z0-9_.-]*$`，≤120）。
- 不同图里 `entity` 相同的节点是同一个东西；同一张图里一个 entity 最多出现一次（`atlas/duplicate-entity`）。
- 没写 `entity` 的节点不参与跨图。atlas 之外 `entity` 不产生任何输出（测试断言加/不加 entity 的单图产物逐字节相同）。
- connection 不做 entity：跨图关系由清单的 `relations` 表达；连线文档已经有 id + body。
- compare 把 `entity` 归入 component 的 semantic 字段。

## 9. 跨图链接语法

| 写法 | 解析 |
| --- | --- |
| `#node:<component-id>` | 阶段一，同图 |
| `#node:<diagram-id>/<component-id>` | 指定图里的节点；若 `<diagram-id>` 就是当前图，退化为同图链接 |
| `#entity:<entity>` | 当前图里画了该实体 → 同图链接；否则跳到它在侧面顺序里的第一次出现 |

- 构建时解析：生成 `<a href="impl-chat.html#focus=send" data-atlas-goto="impl-chat.html" data-atlas-goto-node="send">`。
  没有 JS 时也是可用的相对链接；有 JS 时由 atlas 脚本接管，保留 `theme`/`embed`/`present` 查询参数。抽屉里跨图链接带一个 ↗ 标记。
- 目标不存在 → `reader-docs/unknown-link-target`（evidence 里有 `kind`、`diagram`/`id` 或 `entity`），atlas validate/build 失败。
- **不在 atlas 里渲染时**（`render`/`validate`/`finalize` 单图）这两种写法渲染为惰性文本、不报错——因为单图不知道别的图；
  拼写错误只在 `atlas validate/build` 时暴露。这是刻意的：同一张图既能单独交付也能放进 atlas。

## 10. CLI 与构建流水线

```
archify atlas validate <manifest> [--json] [--strict] [--repo-root path] [--quality standard|showcase]
archify atlas build    <manifest> [--out-dir dir] [--json] [--strict] [--no-finalize] [--repo-root path] [--quality ...]
```

```
loadAtlas (archify/atlas/manifest.mjs)      ← schema(atlas) + 路径 + 重复/未知引用，问题全部收集
atlasIntegrity (archify/atlas/report.mjs)   ← 孤儿正文、孤立实体、出 atlas 的下钻、无文档节点统计
写临时 atlas-context.json（atlasContext()）
每张图：
  validate → 直接跑 architecture 渲染器到临时目录
  build    → archify finalize architecture <json> <out>/<id>.html --out-dir <out>/receipts
            （validate、deliver、check、browser-check 全部照常）
  环境变量：ARCHIFY_ATLAS_CONTEXT=<context.json>、ARCHIFY_ATLAS_DIAGRAM=<id>、ARCHIFY_DOCUMENT_BASE=<图目录>
  渲染器 loadDiagram：readAtlasContext() → loadReaderDocuments(..., { resolveLink }) 解析跨图链接
                      → 读者数据旁边挂 atlas 页面数据 → injectReaderAddon 多注入 atlas 的 style/JSON/script
index.html（跳转页）、atlas-report.json
```

- **为什么走环境变量注入而不是事后改 HTML**：atlas 外壳在渲染时就进页面，finalize 的 check / browser-check
  检查的就是最终页面，delivery 回执的哈希也对得上；事后注入会让回执失效、也绕过检查。
- **为什么 build 默认跑完整 finalize**：实测每张图约 3 秒（含 browser-check），4 张图的示例约 12 秒，可以接受；
  `--no-finalize` 只跑渲染器（schema、源码核对、正文、跨图链接、布局仍然全检），用于快速迭代，产物没有 delivery 回执。
- `--quality` 原样传给 finalize（不传时用 finalize 的默认 showcase）；`--repo-root` 用于各图的 sources 核对。
- 输出目录：`<id>.html` + 上游的 `<id>.delivery.json`、`receipts/`（finalize / browser-check 回执）、`index.html`、`atlas-report.json`。
  输出目录不能包含任何输入图。不会清理已从清单删除的旧页面。
- 退出码：0 通过；1 有错误（或 `--strict` 下有警告）；2 参数错误。

## 11. 完整性报告（`atlas-report.json` / `--json` / 人读摘要）

```
{ schemaVersion, command, manifest, title, strict, ok,
  errors: [diagnostic], warnings: [diagnostic], info: [diagnostic],
  stats: { facets, diagrams, entities, relations,
           documents: { scanned, referenced, orphans: [path] },
           isolatedEntities: [entity],
           undocumented: { total, nodes, byDiagram: { <id>: { nodes, undocumented, ids } } } },
  pages?: [{ diagram, facet, input, path, finalize?, gates?, receipt? }], index?, outDir?, reportPath? }
```

| 级别 | code | 含义 |
| --- | --- | --- |
| 错误 | `atlas/manifest-missing` / `atlas/manifest-invalid` | 清单读不到 / 不符合 schema（致命，其余不再检查） |
| 错误 | `atlas/diagram-missing`、`atlas/diagram-invalid`、`atlas/duplicate-diagram`、`atlas/diagram-output-name`、`atlas/output-collision`、`atlas/duplicate-facet`、`atlas/duplicate-relation-kind` | 图文件缺失/越界/非 architecture、重复、页面名冲突 |
| 错误 | `atlas/duplicate-entity` | 同一张图里 entity 重复 |
| 错误 | `atlas/unknown-entity`、`atlas/unknown-relation-kind` | relations 引用了没有任何图声明的 entity / 未声明的 kind |
| 错误 | `reader-docs/unknown-link-target` | 跨图链接目标不存在（以及各图自身的所有渲染/finalize 诊断，带 `subject.diagram`） |
| 警告 | `atlas/orphan-document` | 清单目录树下的 `.md`/`.markdown` 没有被任何节点/连线的 `body` 引用（跳过隐藏目录、`node_modules`、输出目录、`orphan_ignore`） |
| 警告 | `atlas/isolated-entity` | 有 entity 但只出现在一张图里、且没有任何 relation |
| 警告 | `atlas/drilldown-outside-atlas` | 下钻 href 指向的页面不在 atlas 里 |
| info | `atlas/undocumented-nodes` | 每张图里既没有 `body` 也没有 `explanation` 的节点数和 id |

`--strict` 把警告升级为失败。「无文档节点」刻意做成 info 而不是警告：它是覆盖率统计，几乎每个 atlas 都会有，
放进警告会让 `--strict` 失去意义。

## 12. Viewer（`archify/assets/atlas-facets.{js,css}`，仍是注入，不改模板）

- **侧面切换**：页眉标题上方一行：atlas 标题 + 侧面分段按钮（当前高亮，`aria-current`）；当前侧面有多张图时，
  下面一行列出这些图（入口标「入口」，当前图高亮，`aria-current="page"`）。按钮本身是指向入口图的真实链接（无 JS 也能用）。
- **切侧面保持选中（最短路径）**：构建时对每个 entity 预先算好到每个侧面的最短路径（`facetRoutes()`，
  `renderers/shared/atlas/atlas-context.mjs`）。图的顶点是 entity（同一 entity 在多张图里出现仍是一个顶点，
  "同 entity 跨图"即距离 0），边是清单 `relations`（双向）。BFS 从当前选中节点的 entity 出发，
  找到目标侧面里**最近的一批** entity；同距离有多个时取第一个——顺序确定：按 BFS 发现顺序，邻接表按清单 relations 顺序。
  跳数上限 `MAX_FACET_HOPS = 3`，更远的侧面视为不可达，打开入口图。
  - 距离 0（同一实体）：如果当前图属于目标侧面，优先留在当前图；否则取该实体在侧面顺序里的第一次出现。
  - 距离 1（直接相关）：行为与之前完全一致（relations 顺序中第一个在目标侧面画出来的相关实体）。
  - 距离 ≥2（间接）：跳转 URL 为 `<page>#focus=<id>&atlas-via=<起点 entity>`；落地页在卡片顶部显示
    「同样从「<起点>」可达」分组，列出同距离的其余候选（各带路径说明）。上游 `#focus` 解析忽略多出的参数。
  - 例：设计「消息历史」(cap-history) → 部署：cap-history ←realizes— message-store —runs_on→ pg-primary（2 跳），
    同距离的还有经由 chat-service 的 chat-pod；示例清单把 `message-store → cap-history` 写在前面，所以落在 pg-primary。
  同侧面的图 chips 也会在目标图画了该 entity 时带上选中。切换处理放在 window capture 阶段，先于上游 Passport 的“外部点击即清除选中”。
- **Passport「其它侧面」区块**（插在上游「子图」区块之后）：标题旁显示 entity id；「同一实体」列出别的图里的同 entity 节点；
  然后按 `relation_kinds` 顺序、先正向（`label`）后反向（`inverse_label`）分组列出相关实体的每一次出现。
  每项是链接：同页 → 直接聚焦；别页 → `<page>#focus=<id>`。钉住连线时不显示该区块。复用上游 `semantic-passport-drilldown*` 样式。
  之后是**间接相关**：只针对直接项到不了的侧面（最短距离 ≥2），按侧面分组（「部署 · 间接相关」），
  列出最近一批候选，每项副标题写路径（「经由 PostgreSQL · 部署于」；多个中间实体用 → 连接，反向边用 inverse_label）。
  每组超过 3 项时其余折叠进 `<details>`（「另外 N 项」）。
- **跳转**：一律用上游 `#focus=<id>` 深链（目标页加载即选中并对准镜头），保留 `theme`/`embed`/`present`；不加 `?from=`
  （横向跳转不是父子关系；浏览器后退照常可用；下钻仍由上游 `?from=` 负责）。
- 深浅色与 preset 跟随模板变量；`data-embed="true"` 时隐藏切换控件；打印隐藏。
- 窄屏（≤760px）：侧面按钮与图 chips 横向滚动；Passport 在 atlas 页里允许纵向滚动（上游 Passport 在 375px 下比舞台高，
  底部区块会被裁掉，这里只在 atlas 页面放开，不影响普通页面）。375px 实测 `scrollWidth == 375`。
- canonical 导出：atlas 数据在 SVG 外的 `#archify-atlas-data` JSON 块，切换控件和卡片区块都是 SVG 外的 DOM，导出只克隆 SVG（测试断言）。
- 运行时数据契约 `#archify-atlas-data`：
  `{ schemaVersion: 1, title, current, facets: [{id, label, description?, entry, diagrams}], diagrams: { <id>: { href, title, facet, nodes: { <nodeId>: { label, entity } } } }, kinds: [{id, label, inverse}], relations: [{from, to, kind, note?}], routes: { <entity>: { <facetId>: { distance, candidates: [{ entity, places: [{diagram, node}], path: [{entity, kind, direction}] }] } } }, maxHops, labels }`。
  `routes` 覆盖所有 entity（落地页要用起点 entity 的路由），体积约为 entity 数 × 侧面数 × 同距离候选数。
  只含带 entity 的节点。阶段一的 `#archify-atlas-reader-data` 契约不变（仍是 `schemaVersion: 1`，atlas 数据不混进去）。
- 暴露 `Archify.atlas`：`current()`、`facet()`、`facetTarget(facetId)`、`route(entity, facetId)`、`entityOf(nodeId)`、`occurrences(entity)`、`go(diagramId, nodeId)`。

## 13. 新增 / 改动文件（阶段二）

新增：`archify/schemas/atlas.schema.json`、`archify/atlas/{manifest,report,build,cli}.mjs`、
`archify/renderers/shared/atlas/atlas-context.mjs`、`archify/assets/atlas-facets.{js,css}`、
`archify/examples/atlas/**`（三侧面四张图示例）、`test/atlas-facets.test.mjs`。

与上游的差异（在第 4 节基础上追加，合并上游时逐项检查）：

1. `archify/schemas/common.schema.json`：新增 `$defs/atlasEntity`；`architecture.schema.json` component 加 `entity`。
2. `archify/scripts/generate-validators.mjs`：类型列表加 `atlas`；`generated-validators.mjs` 重新生成。
3. `archify/renderers/shared/cli.mjs`：`loadDiagram` 读 atlas 上下文、把 `resolveLink` 传给 `loadReaderDocuments`、
   把 atlas 页面数据挂在 `readerDocuments.atlas` 上（`render-architecture.mjs` 不需要再改）。
4. `archify/bin/archify.mjs`：`case 'atlas'`，懒加载 `../atlas/cli.mjs`（与 `pr` 相同方式，最小 CLI 模块集合不受影响）；
   `archify/bin/cli/runtime.mjs` 的 `COMMAND_USAGE` 加 `atlas` 两行。
5. `archify/bin/cli/compare-command.mjs`：渲染 base/head 快照时传各自的 `ARCHIFY_DOCUMENT_BASE`（阶段一遗留）。
6. `archify/delta/architecture-delta.mjs`：component `entity` 归 semantic；`test/architecture-delta.test.mjs` 同步。
7. fork 模块：`markdown.mjs`（`classifyLink` 新增 `diagram-node`/`entity`，`renderMarkdown(src, { resolveLink })`）、
   `document-bodies.mjs`（`loadReaderDocuments(..., { resolveLink })`，未解析的跨图链接报错）、
   `reader-addon.mjs`（有 `documents.atlas` 时多注入 atlas 资源与文案）。
8. 文档：authoring-contract「Atlas manifests (fork)」、viewer-runtime 一条、schemas/README 一行 + 一句。

atlas 脚本额外依赖的上游接口：`Archify.focus.active()/relationship()/set()/reposition()`、`Archify.view.reveal()`、
上游 `#focus=` 深链（`syncFocusFromHash`）、`.container > .header` 与 `.header-row`、`#focus-drilldowns`、
上游 document capture 阶段的外部点击清除逻辑（因此 atlas 点击放在 window capture）、`semantic-passport-drilldown*` 样式。

## 14. 已知不足（阶段二）

- 只支持 architecture 图进 atlas；其它图类型没有 `entity`。
- 页面 UI 文案只内置 en / zh-CN / zh-TW。
- 相关实体在多个图里出现时，卡片里每次出现各列一项，实体多时列表会长（已限高滚动）。
- 切侧面在同距离候选中只按 relations 顺序取第一个，没有按语义加权；其余候选在落地卡片里可见（间接时）或在目标卡片的直接关系里可见（1 跳时）。
  作者可以通过调整清单里 relations 的顺序决定首选。跳数上限固定为 3，不可配置。
- 间接项只在「直接项到不了的侧面」显示；一个侧面既有直接项又有更远的项时，更远的不列出。
- build 顺序执行各图的 finalize；图多时耗时线性增长（约 3 秒/图）。没有增量构建、不清理旧页面。
- 阶段一遗留的「回执不绑定 md」同样适用于 atlas：md 改了旧回执不会失效；atlas build 每次都重新 finalize，所以 atlas 产物本身总是最新的。
  另外 delivery 回执也不绑定 atlas 上下文（别的图改了 entity/relations 不会让这张图的回执失效）。
- 孤儿正文扫描在清单目录树内最多 5 万个条目，清单放在大仓库根目录时会截断并警告。
