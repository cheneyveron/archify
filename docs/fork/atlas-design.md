# Atlas 阶段一：节点与连线的阅读文档

> 阶段二（侧面、跨图身份、atlas 清单）见本文后半部分「Atlas 阶段二」；
> 阶段三（多仓库源码引用、按工作区核对、锁文件与过期检测、源码链接模板、状态标记）见「Atlas 阶段三」；
> 阶段四（基线 git 版本对比、带变化标注的图集站点 `atlas diff`）见「Atlas 阶段四」。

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

---

# Atlas 阶段三：活文档（多仓库源码、过期检测、状态）

目标：图集是一个多仓库项目的"活文档"——agent 改代码前读图集，改完代码同步改图集。为此源码引用要
(1) 能跨仓库，(2) 在"图集和代码同一个提交里改"时也能核对，(3) 代码后来变了能提醒哪些节点可能过期。

## 15. 清单字段（`atlas.schema.json`，全部可选）

```json
{
  "repositories": {
    "nest":     { "path": "..", "url": "https://git.best.pm/nest/nest",
                  "link_template": "https://git.best.pm/nest/nest/src/commit/{revision}/{path}#L{line}-L{end_line}" },
    "nest-web": { "path": "../../nest-web",
                  "link_template": "https://git.best.pm/nest/nest-web/src/branch/main/{path}#L{line}-L{end_line}" },
    "nest-apple": { "path": "../../nest-apple", "link_mode": "local-only" }
  },
  "default_repo": "nest"
}
```

| 字段 | 约定 |
| --- | --- |
| `repositories` | id（`^[A-Za-z][A-Za-z0-9_.-]*$`）→ 仓库。**声明了它，图集就切换到"图集管理的源码核对"**；不声明则一切照旧（见 §18）。最多 32 个 |
| `repositories.<id>.path` | 必填。本机检出目录：相对**清单所在目录**（可以用 `..` 走出去，兄弟仓库就是 `../../nest-web`）或绝对路径。可以是 Git 仓库里的子目录，此时 `sources[].path` 相对这个子目录 |
| `.label` | 页面上显示的仓库名，默认 id |
| `.url` | 远端地址，显示与身份用；不和本地 origin 比对（不像单图的 `meta.repository`）。github.com / gitee.com / gitlab.com 的 HTTPS 地址在没有 `link_template` 时用上游的链接规则生成链接 |
| `.link_template` | `https://…` 链接模板，占位符 `{path}`（逐段 URL 编码）、`{revision}`（核对用的提交：工作区模式是 HEAD，revision 模式是该 revision）、`{line}`、`{end_line}`（缺省等于 `line`）。引用没有行号时，含 `{line}`/`{end_line}` 的 `#…` 片段整段去掉。只接受 https、不带用户名密码的结果，否则不出链接 |
| `.link_mode` | `local-only` 关闭该仓库的链接 |
| `.revision` | 40 位 SHA。写了就按这个提交核对该仓库（显式 revision 模式），否则按工作区 |
| `default_repo` | 没写 `repo` 的引用的默认仓库；只声明了一个仓库时可省略 |

图里：

| 字段 | 位置 | 约定 |
| --- | --- | --- |
| `repo` | `components[].sources[]`、`connections[].sources[]` | 仓库 id。只有 atlas 用；单图核对忽略它 |
| `meta.repo` | architecture `meta` | 本图引用的默认仓库 id。只有 atlas 用 |
| `status` | `components[]`、`connections[]` | `live`（默认）/ `retired` / `planned` |
| `since` | 同上 | `YYYY`、`YYYY-MM` 或 `YYYY-MM-DD` |

引用归属哪个仓库，按顺序取第一个：`sources[].repo` → 图的 `meta.repo` → 图的 `meta.repository.url` 与某个
`repositories[].url` 指向同一仓库（便于旧图迁移）→ 清单 `default_repo` → 唯一的仓库。都没有 → `atlas/source-repo-required`。

## 16. 核对（工作区模式）

声明了 `repositories` 的图集，`atlas validate/build` 在 atlas 进程里一次性核对所有图的所有引用，
**不再**走单图的 `meta.repository` + `--repo-root` + revision 路径；结果（每张图一份 evidence 负载，形状同上游）
经 atlas 上下文文件交给渲染器，渲染器拿到就不再调用 `verifyRepositoryEvidence`。

- 工作区模式：读工作区文件。要求：路径是仓库相对 POSIX 路径（无 `..`、不进 `.git`、realpath 不越出仓库根），
  文件或目录存在，`line ≤ end_line ≤ 文件行数`，目录不能带行号。**不要求提交**：图集和代码在同一个提交里改、
  文件还没提交都可以核对。
- revision 模式（仓库写了 `revision`）：同样的检查改为读该提交里的 blob/tree（`git cat-file` / `git show`，不读工作区）。
- 每个仓库记录 HEAD 和是否有未提交改动（`git status --porcelain`，限定在该路径下），进报告 `stats.sources.repositories`
  和页面卡片的仓库标签（`nest @ 585b9d4-dirty`）。
- **缺仓库降级**：某仓库路径在本机不存在（或 revision 不可用）→ 它的引用全部"未核对"，每个仓库一条
  `atlas/repo-unavailable` 警告（含引用数、涉及的图）；`--strict` 下失败。未核对的引用不进页面的"已核对源码"。
  其它仓库照常核对、照常构建。
- `--repo <id>=<path>`（可重复）覆盖清单里的路径，用于 worktree 等兄弟目录位置变了的场景；未声明的 id 是错误。
- 错误码：`atlas/source-missing`、`atlas/source-line-out-of-range`、`atlas/source-line-invalid`（end_line 无 line / end<line）、
  `atlas/source-directory-line`、`atlas/source-path-invalid`（含 symlink 越界）、`atlas/source-unreadable`、
  `atlas/source-repo-unknown`、`atlas/source-repo-required`、`atlas/repo-revision-unavailable`、`atlas/repo-override-unknown`。
  `subject` 带 `diagram`、`input`、`path`（`/components/<i>/sources/<j>`）、`nodeId` 或 `relationshipId`。
- build 有任何错误时不生成页面（与阶段二一致）。

页面里的 evidence 负载：`{ schemaVersion: 1, verified: true, mode: "atlas", repository: {url, revision, shortRevision, label, href?},
repositories: { <id>: { label, mode, revision, dirty? } }, referenceCount, nodes, relationships? }`。
`repository` 是本图的默认仓库（取不到就是第一个被引用的仓库），供上游卡片的仓库标签和 delivery 回执使用
（回执里 `evidence.repository` = 该仓库 url，没有 url 时是 `atlas-repository:<id>`；`revision` = HEAD）。
**图集声明了多个仓库时**，非默认仓库的引用在卡片里显示为 `nest-web:src/api.ts`（`path` 带前缀，`repoPath` 是原路径，`repo` 是 id），
因为上游卡片只有一个仓库标签。

## 17. 锁文件与过期检测

`<name>.atlas.lock.json` 放在 `<name>.atlas.json` 旁边，应提交进 git：

```json
{
  "schema_version": 1,
  "kind": "atlas-lock",
  "references": [
    {"diagram":"impl-services","owner":"component:chat","repo":"nest","path":"server/chat.go","line":6,"end_line":11,"sha256":"e0f0…","head":"585b9d4…"},
    {"diagram":"impl-services","owner":"connection:web-chat","repo":"nest-web","path":"src/api.ts","line":2,"sha256":"cab6…","head":"cc5c966…","dirty":true}
  ]
}
```

- 一条引用一行（单行 JSON），按 diagram → owner → repo → path → line → end_line 排序，diff 友好。
- 身份 = `(diagram, owner, repo, path, line, end_line)`；`owner` 是 `component:<id>` 或 `connection:<id>`（无 id 的连线 `connection:#<序号>`）。
  同一身份重复引用只记一次。
- `sha256`：被引行段（按 `\r\n|\n|\r` 切行、`\n` 连接）的 SHA-256；没有行号的文件引用是整文件；目录引用不进锁。
- `head`：写入这条时仓库的 HEAD（非 Git 目录则省略）；`dirty: true`：写入时这个文件本身有未提交改动（内容还没进任何提交）。
- **没变的条目原样保留**（连 `head` 都不改），所以一次 pin 只 diff 真正移动/变化/新增/删除的引用。

`atlas validate/build` 对比工作区与锁（只在声明了 `repositories` 时；锁不存在 → info `atlas/lock-missing`，不算错）：

| 状态 | 判定 | 诊断（警告，`--strict` 失败） |
| --- | --- | --- |
| unchanged | 当前行段哈希 = 锁 | — |
| drift | 不等，但同样行数的窗口在文件别处哈希相等（取离原位置最近的，报告候选数）；窗口内容去空白后少于 8 个字符不算（避免 `}` 之类的误配） | `atlas/source-stale`，`evidence.state: "drift"`，`drift: {line, end_line, candidates}`，"drifted to L8-L13" |
| changed | 找不到 / 整文件引用内容变了 | `atlas/source-stale`，`state: "changed"`，"content changed since it was pinned at abc1234"，fix 里列出该节点的正文 md |
| unpinned | 锁里没有这条（有锁时新加的引用） | `atlas/source-unpinned` |
| obsolete | 锁里有、当前没有任何引用（仓库可用时） | info `atlas/lock-obsolete` |
| unchecked | 仓库不可用 | 不判定，条目保留 |

行号已越界（`atlas/source-line-out-of-range`）的引用也做 drift 搜索——代码上移导致越界时 `--fix-drift` 一样能修。
报告：`stats.sources.lock = { path, present, ok, drift, changed, unpinned, unchecked, obsolete, pinned }`，
顶层 `stale: [{ state, diagram, input, owner, ownerKind, ownerId, ownerLabel, entity?, pointer, repo, path, line, end_line?, bodies: [md], pinnedHead?, drift? }]`。

### 命令

```
archify atlas pin <manifest> [--fix-drift] [--only <diagram>[/<id>]]... [--dry-run] [--repo <id>=<path>]... [--json]
archify atlas affected <manifest> (--files <path>... | --files-from <file|-> | --since [<id>=]<rev>...) [--repo <id>=<path>]... [--json]
```

`pin` 对每条已核对引用：

| 当前状态 | `pin` | `pin --fix-drift` |
| --- | --- | --- |
| unchanged | 保留原条目 | 保留 |
| unpinned | 新增 | 新增 |
| drift | **跳过**（提示用 --fix-drift；不能把错位的行当成"已确认"） | 改写图 JSON 的 `line`/`end_line`，条目换新行号、保留原哈希与 head |
| changed | 接受：写入新哈希和当前 HEAD | 跳过（留给人/agent 看过节点说明后再 pin） |
| 断引用 / 仓库不可用 | 保留原条目，报告 | 同左 |
| obsolete | 删除 | 删除 |

- `--only` 只处理指定图或 `图/节点id`（连线用连线 id），其余条目原样保留——agent 看完一个节点就 `--only impl-services/chat` 只确认它。
- `--dry-run` 只报告不写。断引用存在时 pin 仍写入其余条目，但退出码 1。
- JSON 改写是**最小 diff**：按 JSON pointer 定位到那个数字的字符区间直接替换，缩进、键顺序、同一行的其它内容都不动（测试断言只有两行变化）。

`affected`：

- `--files` 后面跟任意多个路径：绝对路径、相对当前目录的路径（落在哪个声明仓库的目录下就归哪个仓库，取最深的），或 `<repo>:<path>`。
- `--files-from -` 从 stdin 读（`git diff --name-only main | archify atlas affected nest.atlas.json --files-from -`）。
- `--since <rev>`：对每个可用仓库取 `git diff --name-only --relative <rev>`（工作区对比 rev，含未提交）+ 未跟踪文件；`<id>=<rev>` 只对一个仓库。rev 在某仓库不存在 → 跳过并报告。
- 匹配：引用路径等于改动文件，或引用是目录且文件在其下（`.` 匹配全仓库）。不看行号相交。
- 输出按 (图, 节点/连线) 分组：图 JSON 路径、节点 label/entity、命中的引用（pointer、仓库、路径、行号、命中的文件）、正文 md 路径。

示例输出（临时多仓库夹具，见 `test/atlas-sources.test.mjs`）：

```
atlas validate: ok — Nest demo
  warning [atlas/repo-unavailable] Repository nest-apple: …/nest-apple does not exist on this machine; 1 reference(s) in impl-services were not checked.
  warning [atlas/source-stale] impl-services · component chat: nest:server/chat.go L6-L11 drifted to L8-L13 (same content).
          fix: run `archify atlas pin <manifest> --fix-drift` to rewrite the line numbers
  warning [atlas/source-stale] impl-services · component web: nest-web:src/api.ts L1-L4 content changed since it was pinned at cc5c966.
          fix: reread the code, update the node/connection text and sources, then `archify atlas pin <manifest> --only impl-services/web`
  sources: 4 reference(s): 3 verified, 1 unchecked, 0 broken
    nest: …/nest — working tree, HEAD 585b9d4ff71c + uncommitted changes
    nest-web: …/nest-web — working tree, HEAD cc5c966c6b0c + uncommitted changes
    nest-apple: MISSING …/nest-apple — references not checked
  lock: 0 unchanged, 1 drifted, 2 changed, 0 unpinned, 1 unchecked, 0 obsolete
```

## 18. 兼容性

- 清单不声明 `repositories`：完全走阶段二的路径（单图 `meta.repository` + `--repo-root` + revision），报告里没有
  `stats.sources` / `stale`，也不检查锁；`pin`/`affected` 报 `atlas/repositories-required`。测试断言：工作区删掉被引行后
  仍按 revision 通过。
- 单图命令（`render`/`validate`/`finalize`…）不认识 `repo`/`meta.repo`，按原规则核对；不带 `status`/`since` 的图产物逐字节不变
  （golden 58 项；测试另外断言加 `meta.repo` 的单图产物逐字节相同）。
- 声明了 `repositories` 的图集里，带 `sources` 但没写 `meta.repository` 的图不能再单独 `render`（上游要求 `meta.repository`）；
  这类图只通过 `atlas validate/build` 渲染。保留 `meta.repository` 的图两边都能用（atlas 里忽略其 `revision`）。

## 19. 状态标记（`status` / `since`）

- 渲染器侧 `statusPayload()`：任何 component/connection 写了 `status` 或 `since` 才注入 `#archify-atlas-status-data` JSON、
  `archify/assets/atlas-status.{css,js}`；单图和 atlas 页面都生效。只有状态时不注入阅读抽屉。
- Viewer：脚本按 `data-node-id` / `data-edge-id`（无 id 的连线按 from/to/label）给 SVG 元素加 `data-atlas-status`；
  CSS：retired 虚线描边（7 4）+ 内容不透明度 0.42，planned 点线（2 4）+ 0.68；连线同样虚线/点线并降低 `stroke-opacity`、
  停掉流动动画。节点背后的遮罩矩形（`.c-mask`）不降透明度，避免后面的连线透出来。
- 图例：图下方一行 HTML 图例「状态 · 已退役 (n) · 计划中 (n)」（不是 SVG 图例的一项，见不足）。
- Passport：元数据行里一个标签「已退役 · 自 2026-06」；钉住连线时显示连线的状态（「连线 · 已退役」）。
- 没有复用上游 `change`：`change` 是评审用的 before/after 语义（会触发"变更评审"图例和 added/removed 文案），与生命周期不同。
- compare：`status`/`since` 归 semantic；`meta.repo` 与 `meta.output` 一样不参与比较。
- canonical 导出：状态信息只在 SVG 外的 JSON 和运行时属性里，导出的 SVG 里不带样式（测试断言 SVG 字符串不含 `atlas-status`）。

## 20. 新增 / 改动文件（阶段三）

新增：`archify/atlas/{repositories,lock,affected,json-edit}.mjs`、`archify/assets/atlas-status.{css,js}`、
`test/atlas-sources.test.mjs`、`archify/examples/atlas/support-chat.atlas.lock.json`。

改动（与上游的差异，在 §4、§13 基础上追加）：

1. `common.schema.json`：`sourceReferencesWide` 的条目改为新的 `$defs/sourceReferenceWide`（多一个 `repo`），新增
   `atlasRepositoryId`、`atlasStatus`、`atlasSince`；`architecture.schema.json`：`meta.repo`，component/connection 的 `status`、`since`；
   `atlas.schema.json`：`repositories`、`default_repo`、`$defs/repository`。`generated-validators.mjs` 重新生成。
2. `renderers/shared/cli.mjs`：`loadDiagram` 先读 atlas 上下文，上下文带 `sourceEvidence` 时用它代替 `verifyRepositoryEvidence`；
   `renderDiagramHtml` 给 `injectReaderAddon` 传 `status: statusPayload(...)`。
3. `renderers/shared/atlas/reader-addon.mjs`：`statusPayload()`、状态资源注入（与阅读抽屉独立）。
4. `delta/architecture-delta.mjs` + `test/architecture-delta.test.mjs`：`status`/`since` 归类、`meta.repo` 归入忽略字段。
5. `atlas/{build,cli,report}.mjs`：源码核对、锁对比、`pin`/`affected` 子命令、`--repo`；`bin/cli/runtime.mjs` 用法两行。
6. 文档：authoring-contract「Atlas sources, lock and status (fork)」、viewer-runtime 一条、schemas/README 一句。
7. 示例：`support-chat.atlas.json` 声明仓库 `archify`（`../../..`，链接到 GitHub fork），`impl-services` 两条引用（引用示例自己的 md，
   仅为演示）、一个 retired 节点（长轮询接口）和一条 retired 连线；锁文件随示例提交。

## 21. 已知不足（阶段三）

- 状态图例是图下方的 HTML 行，不在 SVG 图例里，也不进 SVG/PNG 导出；导出图里 retired/planned 与普通节点看起来一样。
- 多仓库时卡片顶部只有一个仓库标签（本图默认仓库 @ HEAD）；其它仓库靠路径前缀 `id:` 区分，没有各自的 HEAD 标签（数据在 `repositories` 里）。
- 工作区模式的链接用 `{revision}` = 当前 HEAD；工作区有未提交改动或 HEAD 没推送时，链接上的行号可能对不上远端。
  想链到分支最新版就在模板里写死分支（`src/branch/main/{path}`）。
- drift 只认"原样"的整段移动；段内任何字符变化（含缩进、空白）都算 changed。不做模糊匹配。
- `affected` 只按文件匹配，不看改动的行是否落在被引行段内。
- 锁记录的是被引行段的哈希，不保存原文；changed 时只能告诉你"变了"，看差异要用 `git diff <pinnedHead> -- <path>`。
- 引用的 delivery 回执 `evidence.revision` 是 HEAD，工作区内容不一定等于该提交。
- 仓库 `url` 不和本地 origin 比对（工作区模式的目标是"本机这几个目录"，worktree/镜像的 origin 各不相同）。

---

# Atlas 阶段四：变化审阅（atlas diff）

目标：图集由 agent 随代码维护，项目主人要审阅**每一次**图集变化。给定一个基线 git 版本，生成一份带变化标注的完整图集站点，
CI 常驻托管，agent 在汇报里直接贴某个具体变化的链接。

## 22. 命令（与 CI 约定的契约）

```
archify atlas diff <manifest.atlas.json> --base <git-rev> [--out-dir <dir>] [--no-finalize] [--repo <id>=<path>]... [--strict] [--json]
```

- **基线**从清单所在的 git 仓库读：`git ls-tree -r <rev> -- <清单目录>` 列出 `*.json`/`*.md`/`*.markdown`，一次 `git cat-file --batch`
  导出到临时目录，再用 `loadAtlas()` 原样加载（`archify/atlas/git-tree.mjs`）。`--base` 接受任何 rev（sha、`origin/main`、`HEAD~1`；
  merge-base 由调用方算好传入；浅克隆需先 fetch 到该提交）。基线里没有清单 = 图集首次引入，全部视为新增（`firstIntroduction: true`）；
  基线清单无法加载时警告 `atlas/diff-base-invalid` 并同样按首次引入处理。
- **头部**是工作区当前内容（含未提交、未跟踪文件）；`head.dirty` 只看清单目录下（不含输出目录）的未提交改动。
- 其余选项与 `atlas build` 相同（`--out-dir` 缺省用 `meta.out_dir`，`--quality`、`--repo-root` 也接受），页面经同一条 finalize 流水线产出。
- 退出码：有无变化都是 0；只有清单/图校验失败（或 `--strict` 下有警告）才是 1；`--base` 缺失是参数错误 2；`--base` 不是提交、
  清单不在 git 工作树里 → 1（`atlas/diff-base-unknown`、`atlas/diff-not-a-repository`）。

产物 = `atlas build` 的全部产物（页面、`receipts/`、`atlas-report.json`，`command` 为 `atlas diff`）+ `changes.html` + `atlas-diff.json`；
有变化时 `index.html` 跳到 `changes.html`（第一个侧面入口本身叫 `index.html` 时无法跳转，入口在页面顶部）。

## 23. 变化模型（`archify/atlas/diff-model.mjs`）

| 对象 | 身份 | 变化 |
| --- | --- | --- |
| 侧面 | `facets[].id` | 增 / 删 / 改（label、description、entry、diagrams） |
| 图 | atlas id（页面名） | 增 / 删 / 移到别的侧面（`moved`）/ 文件路径变（`renamed`）；图内 `meta` 字段变化（`output` 与 `repository.revision` 除外）作为一条「图」修改 |
| 节点 | `components[].id` | 增 / 删 / 改 / 仅布局（`layout`） |
| 连线 | `connections[].id`（无 id 时 from→to+label） | 同上 |
| 边界 | kind + label（与 compare 相同） | 增 / 删 / 改（wraps） |
| relations | from + kind + to | 增 / 删 / 改（note） |
| relation_kinds | id | 增 / 删 / 改（label、inverse_label） |
| 正文 md | 清单相对路径 | 增 / 删 / 改 / 改名 |
| 其它文件 | 清单目录下的路径 | `git diff --name-status <rev>` + 未跟踪文件里既不是清单、图，也不是被引用正文的（README、notes、锁文件…） |

- **字段归类复用上游 compare**：`architecture-delta.mjs` 新导出 `ARCHITECTURE_DELTA_FIELD_GROUPS`（就是 compare 用的 COMPONENT/CONNECTION/BOUNDARY_FIELDS），
  topology / semantic / scope / evidence 任一组有变化 = 「已修改」，只有 geometry 组变化 = 「仅布局」（不在图上标、在面板和总览里一行带过）。
  compare 不认识的新字段一律按 semantic 处理。为什么不直接调用 `compareArchitecture()`：它要求所有连线有 id、两边至少一个共同节点 id、
  边界 key 唯一，否则整体拒绝——图集里新增/删除的图、早期没有 id 的连线都会让它失败；而且它的输出是回执形状，没有字段前后值。
- **改名**：同一张图里一删一增的节点，`entity` 相同（或都没有 entity 而 label+type 相同，且唯一）→ 一个「已修改」项，`renamedFrom` = 旧 id，
  字段里有 `id` 前后值；连线比较 from/to 时先经过这个改名表，所以端点改名不算连线修改；一删一增的连线 from/to/label 相同 → 改名。
  正文：一删一增的 md 文件按「去空白后的非空行」算 Dice 相似度，≥ 0.5 取最高分配对 → 改名（`fromPath`），并对两者做内容 diff。
- **正文挂靠**：文件级变化挂到引用它的节点/连线上（头部引用优先，删除的文件挂到基线引用者）。JSON 没变、只有正文内容变的节点也是「已修改」，
  字段 `bodyContent`。
- 字段级前后值：短文本 `{field, before, after}`；长文本（>60 字或含换行，如 explanation）另带 `ops`（`[['=',t],['-',t],['+',t]]`，
  词级：拉丁词/数字整体、CJK 逐字，见 `text-diff.mjs wordDiff`）；`sources`/`drilldowns`/`wraps`/`body` 是集合，给 `added`/`removed`。

## 24. 图上的标注：复用上游 `change`

上游已有「评审用的合并超集」语义：component/connection/boundary 的 `change: added|modified|removed|unchanged`，渲染器画角标、
改描边色（added=`--backend-stroke`、modified=`--cloud-stroke`、removed=`--security-stroke` 点线 + 删除线 + 0.62 透明度），
未变的节点降为「上下文/淡化」，并在 SVG 图例里加四个变化项。diff 构建对**每张有标注项的图**写一份临时的「标注副本」JSON 交给渲染器：

1. `ghosts`：头部图 + 变化标记 + 基线里被删除的节点/连线/边界以 `change: "removed"` 放回（只保留 id、type、label、sublabel、tag、icon、brand、
   explanation、status、since 与几何字段；去掉 body、sources、href、drilldowns、entity，避免引用已不存在的文件/页面/实体）。
   幽灵节点若原属于一个仍存在的边界，会加回该边界的 `wraps`，尽量留在原来的语境里；auto 布局下它们由布局引擎安排位置（与头部布局可能不同）。
2. `marks`：只给头部的项打 added/modified 标记（没有幽灵）。
3. `plain`：头部原样。

按顺序尝试，前一个渲染/finalize 失败（布局门槛、schema）就降级到下一个，并记警告 `atlas/diff-annotation-fallback`；所用方式记在
`atlas-diff.json pages.diagrams.<id>.annotation`。只有 `plain` 也失败才算错误。所以「删除项以幽灵留在图上」在布局代价过高时自动退化，
但删除项**总是**列在总览页和该图的「本图变化」面板里（面板注明「本页未画出」）。

- 标注副本放在临时目录，`ARCHIFY_DOCUMENT_BASE` 仍指向原图目录，所以正文相对路径、finalize 的 validate/deliver/check/browser-check 全部照常；
  回执绑定的是标注副本（diff 站点本来就是评审产物）。
- 新增的图整张不打标记（页面面板写「本图为新增」）；未变化的图照常渲染。作者自己写在 JSON 里的 `change` 在 diff 构建里被覆盖。

## 25. 页面上的变化呈现（`archify/assets/atlas-diff.{js,css}`，仍是注入）

数据走 atlas 上下文：`context.diff = { summary, pages: { <id>: page } }`，渲染器 `atlasDiffPayload()` 取本页那份，`injectReaderAddon` 在
atlas 资源之后注入 `<style id="archify-atlas-diff-style">`、`#archify-atlas-diff-data`、`<script id="archify-atlas-diff-script">`。
没有 `context.diff`（普通 `atlas build`）时一个字节都不多（测试：同一图集的 diff 构建页面去掉这三块后与 build 产物逐字节相同）。

- **顶部**：侧面切换旁固定入口「变化 N」（链接 `changes.html`，N = 总变化数）；有变化的侧面按钮、同侧面图 chips 带数量角标（新增的图标「+」）。
- **「本图变化」面板**（可折叠 `<details>`，插在侧面切换下方）：标题行 `+a ~m −r`；展开后按节点/连线/边界列出每项（状态、名称、改名自），
  每项下列出它的正文变化。点项 → 收起面板、聚焦该节点/钉住该连线；点正文 → 同时打开阅读抽屉定位到 diff。仅布局变化的项一行带过。
  `#atlas-diff=panel` 打开面板。
- **Passport「本次变化」区块**（在元数据行之下、已核对源码之上）：状态、改名自、每个字段的前后值（`<del>`/`<ins>`，长文本词级 diff，
  集合字段 ± 列表），正文内容变化给「变化 →」按钮直接打开该正文的 diff。钉住连线时标题为「本次变化 · 连线」。全部用 `textContent` 生成。
- **阅读抽屉**：修改/改名的正文在章节标题下有状态、`+N −M`（块数）、「变化 / 现在」切换，默认「变化」；新增正文整篇左侧绿条 + 「新增正文」；
  删除的正文不在节点上（节点可能也没了），在总览页里 `<details>` 展开读原文。
- 深浅色与 preset 都取模板变量；375 宽实测 `scrollWidth == 375`；打印隐藏；SVG/PNG 导出不含任何 diff 信息（测试断言）。
- 暴露 `Archify.atlasDiff`：`summary()`、`page()`、`item(kind, id)`、`openBody(path)`。

## 26. 正文 diff 的算法与粒度（`archify/atlas/text-diff.mjs`，构建时算好）

1. 把基线与头部 markdown 各切成**单元**：段落、标题、列表项（含其续行）、引用块、表格行（表头也是一行）、代码块的每一行；
   空行、围栏、表格分隔行、分隔线是结构单元（参与对齐但不高亮）。切分规则与 `markdown.mjs` 的块解析一致。
2. 对单元序列做 LCS（先去掉公共前后缀；剩余部分超过 400 万格时退化为整段替换）。
3. 合并出一份 markdown：未变单元取头部文本，删除/新增单元在内容起点插入私有区哨兵字符（U+E001 / U+E000）。作者文本里原有的这两个字符先换成 U+FFFD，
   哨兵不可能被伪造。
4. 合并稿交给**原有的** `renderMarkdown()`（同样的转义与链接白名单），再做后处理：代码块里含哨兵的行包成
   `<span class="atlas-diff-line atlas-diff-add|del">`；其它哨兵所在的最内层 `p`/`li`/`tr`/`h*`/`blockquote` 加
   `class="atlas-diff-block atlas-diff-add|del"`（同时含两种 → `atlas-diff-mod`）；去掉哨兵。
5. 折叠：顶层块里离变化超过 1 块的连续未变块（≥2 块）包成 `<details class="atlas-diff-fold"><summary>… N 行未变</summary>`，
   N = 这些块的可见行数（表格按行、代码按行、列表按项、其它按 1）。

安全性：diff 只往作者文本里加两个哨兵字符，HTML 仍完全由 `renderMarkdown` 生成；后处理只加固定的 class、固定的 `<span>` 与 `<details>`。
测试里恶意 markdown（`<script>`、`<img onerror>`、`javascript:` 链接）在 diff 里仍是转义文本/惰性链接。
页面运行时只把这段构建时 HTML 放进抽屉（与阶段一相同的信任边界）。

粒度取舍：段落是一个单元，段内改一个字整段红绿各一份（没有在 markdown 上做词级 diff，因为行内语法会被拆坏）；
列表项、表格行、代码行是独立单元，所以表格加一行、代码改一行都只高亮那一行。

## 27. `changes.html` 与 `atlas-diff.json`

`changes.html`（`archify/atlas/diff-page.mjs`）：自包含静态页，主题跟随 `?theme=` / `localStorage['archify-theme']`（与图集页共用）/ 系统，
右上角切换。顶部：基线与头部（短 sha、提交标题、提交时间；头部有未提交改动时注明「含未提交改动」），四个总数（新增/已修改/已删除节点+连线+边界，正文变化数）；
然后「清单」区（侧面、图、relations、relation_kinds、清单字段）、按侧面 → 图分组的项目列表（每项可点，正文挂在所属项下面）、「其它文件」。
无变化时写「无变化」。锚点：`#manifest`、`#facet-<id>`、`#diagram-<id>`、`#body-<diagram>-<文件>`（删除的正文）、`#files`。

深链（稳定，写进 authoring-contract，agent 可直接贴）：

| 变化 | 链接 |
| --- | --- |
| 节点（含删除后的幽灵） | `<page>#focus=<node-id>` |
| 连线 | `<page>#relation=<connection-id>`（上游钉住连线的深链；无 id 的连线只链到页面） |
| 正文 | `<page>#focus=<node-id>&atlas-diff=body:<作者写的 body 路径>`（连线：`#relation=…&atlas-diff=…`） |
| 删除的正文 / 已删除的图 | `changes.html#body-…` / `changes.html#diagram-<id>` |
| 清单项 | `changes.html#manifest` |

`atlas-diff.json`（同时是 `--json` 的输出）：

```json
{
  "schemaVersion": 1, "command": "atlas diff", "manifest": "/…/atlas/nest.atlas.json", "title": "…", "ok": true, "strict": false,
  "base": { "rev": "ec47f64", "sha": "ec47f6485bf4…", "short": "ec47f64", "subject": "atlas: lock file (646 source references pinned)", "date": "2026-12-08T09:05:41-05:00", "manifest": true },
  "head": { "sha": "55fd5cca0292…", "short": "55fd5cc", "subject": "atlas: pin the client atlas-docs comment edits; …", "date": "…", "dirty": false },
  "changed": true, "contentChanged": true, "firstIntroduction": false,
  "counts": { "total": 10,
    "diagrams": { "added": 0, "removed": 0, "changed": 2, "moved": 0, "renamed": 0 },
    "components": { "added": 2, "removed": 0, "modified": 3, "renamed": 0, "layout": 0 },
    "connections": { "added": 3, "removed": 0, "modified": 0, "renamed": 0, "layout": 0 },
    "boundaries": { "added": 0, "removed": 0, "modified": 0, "layout": 0 },
    "bodies": { "added": 1, "removed": 0, "modified": 3, "renamed": 2 },
    "facets": { … }, "relations": { "added": 2, "removed": 0, "modified": 0 }, "relationKinds": { … }, "manifest": 0, "otherFiles": 3 },
  "items": [
    { "scope": "manifest", "kind": "relation", "change": "added", "id": "nest-apple.macshell realizes cap-chat", "from": "nest-apple.macshell", "to": "cap-chat", "relationKind": "realizes", "fields": [], "href": "changes.html#manifest" },
    { "scope": "diagram", "kind": "component", "change": "modified", "facet": "implementation", "diagram": "impl-nest-apple", "id": "nest-apple", "label": "Nest App",
      "fields": ["explanation", "body", "sources", "bodyContent"], "bodies": [{ "path": "docs/nest-apple/nest-apple/readme-workbench.md", "change": "modified" }],
      "href": "impl-nest-apple.html#focus=nest-apple" },
    { "scope": "diagram", "kind": "body", "change": "renamed", "facet": "implementation", "diagram": "impl-nest-apple",
      "owner": { "kind": "component", "id": "nest-apple-macshell", "label": "Mac 网页整壳" }, "path": "docs/nest-apple/nest-apple-macshell/bridge.md",
      "file": "implementation/docs/nest-apple/nest-apple-macshell/bridge.md", "fromPath": "docs/nest-apple/nest-apple/mac-web-shell-bridge.md", "addedBlocks": 1, "removedBlocks": 1,
      "href": "impl-nest-apple.html#focus=nest-apple-macshell&atlas-diff=body:docs/nest-apple/nest-apple-macshell/bridge.md" },
    { "scope": "file", "kind": "file", "change": "modified", "path": "nest.atlas.lock.json" }
  ],
  "diagrams": { "impl-nest-apple": { "status": "changed", "count": 7, "facet": "implementation", "title": "实现 · nest-apple 内部", "href": "impl-nest-apple.html" } },
  "facets": { "implementation": 8 },
  "otherFiles": [{ "change": "modified", "path": "MIGRATION.md" }],
  "pages": { "outDir": "…", "index": "index.html", "changes": "changes.html", "diagrams": { "impl-nest-apple": { "href": "impl-nest-apple.html", "annotation": "marks", "finalize": "pass" } } },
  "errors": [], "warnings": [], "info": [], "timings": { "baseline": 549, "compare": 354, "build": 316244, "total": 316793 }
}
```

- `changed`：有任何变化（含「其它文件」）；`contentChanged`：清单/图/正文有变化（只改了锁文件、README 时为 false）。CI 用 `changed` 决定要不要发布。
- `counts.total` = 总览里的条目数（清单项 + 图 meta 修改 + 节点/连线/边界的增删改，不含仅布局、不含正文——正文挂在项下面，单独计在 `counts.bodies`）。
- `items[].kind`：`facet` / `diagram` / `relation` / `relation_kind` / `setting`（清单级），`component` / `connection` / `boundary` / `body`，`file`。

## 28. 新增 / 改动文件（阶段四）

新增：`archify/atlas/{diff,diff-model,diff-page,diff-links,text-diff,git-tree}.mjs`、`archify/assets/atlas-diff.{js,css}`、`test/atlas-diff.test.mjs`。

改动（与上游的差异，在 §4、§13、§20 基础上追加）：

1. `delta/architecture-delta.mjs`：新增一行导出 `ARCHITECTURE_DELTA_FIELD_GROUPS`（不改任何已有逻辑）。
2. `renderers/shared/cli.mjs`：atlas 页面数据旁多挂 `diff: atlasDiffPayload(atlas)`（仅当上下文有 `diff`）。
3. `renderers/shared/atlas/atlas-context.mjs`：`ATLAS_DIFF_DATA_ID`、`atlasDiffPayload()`。
4. `renderers/shared/atlas/reader-addon.mjs`：`diffLabels()`（en / zh-CN / zh-TW）、diff 资源注入。
5. `atlas/build.mjs`：`buildAtlas(manifest, { diff })` 的计划钩子（输入替换与降级、上下文扩展、index 跳转目标、收尾写页面）；
   不传时行为与产物不变。`atlas/cli.mjs`：`diff` 子命令；`bin/cli/runtime.mjs` 用法一行。
6. 文档：authoring-contract「Atlas change review (fork)」、viewer-runtime 一条。

## 29. 已知不足（阶段四）

- 只比较「清单目录下」的内容；正文必须在清单目录树内（阶段一/二的规则本来如此）。基线读的是清单所在仓库，客户端仓库的源码变化不在 diff 范围内
  （那是 `atlas affected` 的事）；源码引用的增删改作为节点的 `sources` 字段变化出现。
- 改名识别是启发式的：只在同一张图内配对节点；节点从一张图挪到另一张图显示为一删一增（entity 相同也一样）；正文改名阈值固定 0.5。
- 幽灵节点在 auto 布局里由布局引擎重新安排，图的样子可能与头部版本不同；布局门槛不过时退化为无幽灵（见 §24），删除项只在面板与总览里。
- 正文 diff 的粒度是块：段落内改一个字整段红绿；引用块整块为一个单元；大表格/长代码块内部未变的行不折叠（只折叠顶层块）。
- 「仅布局」变化不在图上标出；边界改 label 显示为一删一增（与 compare 相同的 kind+label 身份）。
- diff 站点仍逐图 finalize，耗时与 `atlas build` 相同（Nest 实测见汇报），另加每张有标注项的图可能的降级重试。
- 第一个侧面入口本身输出为 `index.html` 时，`index.html` 不能跳到 `changes.html`。
