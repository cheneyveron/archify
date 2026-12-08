# Atlas 阶段一：节点与连线的阅读文档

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
- `architecture compare`（delta）在 staging 里渲染 base/head 快照，没有传 `ARCHIFY_DOCUMENT_BASE`，
  带 `body` 的图做 compare 会报 `reader-docs/body-file-missing`。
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
