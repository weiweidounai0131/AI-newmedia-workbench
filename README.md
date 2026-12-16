<div align="center">

<img src="./src/assets/app-icon.png" alt="AI新媒体工作台" width="96" height="96" />

<h1>AI新媒体工作台</h1>

<p><strong>面向新媒体创作者与运营团队的跨平台原生桌面工作台（Rust + Tauri 2）</strong></p>

<p><strong>营销日历 → 热点选题 → 借势 → 改写 → 提示词 → 多协议出图 → 新媒体排版 → 无限画布海报拼装与视频成片 → 本地素材库</strong></p>

<p>
  <a href="https://github.com/weiweidounai0131/AI-newmedia-workbench/releases/latest">
    <img src="https://img.shields.io/github/v/release/weiweidounai0131/AI-newmedia-workbench?style=flat-square&amp;label=Release&amp;color=2563eb" alt="Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/Platform-macOS%20(Apple%20Silicon)%20%7C%20Windows%20(x64)-111827?style=flat-square" alt="Platform" />
  <img src="https://img.shields.io/badge/Core-Rust%20%2B%20Tauri%202-ea580c?style=flat-square&amp;logo=tauri&amp;logoColor=white" alt="Rust + Tauri 2" />
  <img src="https://img.shields.io/badge/UI-React%2018%20%2B%20HeroUI%20%2B%20Motion-7c3aed?style=flat-square&amp;logo=react&amp;logoColor=white" alt="React 18 + HeroUI + Motion" />
  <a href="#v1x--v32-原生架构进化">
    <img src="https://img.shields.io/badge/Size-macOS%20~10%20MB%20%7C%20Win%20~5%20MB-159a58?style=flat-square" alt="安装包参考体积，macOS 约 10 MB，Windows 约 5 MB" />
  </a>
  <img src="https://img.shields.io/badge/Python-Zero%20Dependency-0f766e?style=flat-square" alt="Zero Python" />
</p>

<p>
  <a href="#项目简介">✨ 项目简介</a> ·
  <a href="#界面预览">🖼️ 界面预览</a> ·
  <a href="#v1x--v32-原生架构进化">⚡ 架构对比</a> ·
  <a href="#核心功能一览">🚀 核心功能</a> ·
  <a href="#ai-能力与多协议支持矩阵">🧠 AI 能力</a>
</p>

<p>
  <a href="#下载与安装">⬇️ 下载与安装</a> ·
  <a href="#本地开发与构建">🛠️ 本地开发</a> ·
  <a href="#上游项目与开源致谢">🙏 上游致谢</a> ·
  <a href="./RELEASE_NOTES.md">版本说明</a>
</p>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/screenshots/02-home-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/screenshots/01-home-light.png" />
  <img src="./docs/screenshots/01-home-light.png" alt="AI新媒体工作台 首页仪表盘" width="100%" />
</picture>

</div>

---

## 项目简介

**AI新媒体工作台** 把营销节点、平台热榜、内容改写、配图生成、公众号排版、短视频制作和本地素材库管理放在同一个桌面应用里。**v3.2.0** 把海报排版带入「无限画布」。把背景、Logo 和标题分别连到「图片拼装」，就能在同一套版式上替换素材、制作系列封面，也能把成图接到视频节点作为首帧。

- **苹果风手写开屏**　纯三次贝塞尔曲线逐笔写出渐变色 `welcome`，背景跟随深浅主题，笔迹淡出后平滑过渡到主界面。按 Esc 或双击可跳过。
- **极致轻量化**　采用 Rust + Tauri 2，双平台安装包为 MB 级，仓库记录的参考体积较 v1.x 缩小 99% 以上。
- **零外部运行时**　桌面端无需另装 Python 或 Playwright。平台主动搜索及部分链接解析通过 Rust CDP 复用本机 Chrome 或 Edge，视频抽帧、裁剪和合成使用本机 FFmpeg。
- **全协议多模型自由切换**　五大能力槽位可独立配置供应商和模型，覆盖 OpenAI、Anthropic、Gemini 与视频生成协议，也可使用自动发现的本机 Codex CLI 或 Claude CLI。
- **隐私与密钥本地掌控**　素材库存放在用户指定的本地目录，界面展示 **选题 / 借势 / 改写 / 排版 / 图片**。为兼容已有素材库，「借势」和「改写」分别沿用本地物理目录 `创意` 和 `洗稿`。API 密钥保存在本机，macOS 使用 `scrypt` 派生密钥及 AES-256-GCM 加密，Windows 优先使用系统凭据管理器。远端模型会收到任务所需的文本或媒体。

> 原 v0.1.x Electron 版本源码保留于历史分支。 [v1-electron](https://github.com/weiweidounai0131/AI-newmedia-workbench/tree/v1-electron)

---

## 界面预览

**10 张 Retina 实机截图**，使用演示数据。画布截图展示视频工作流，海报拼装操作见下方「无限画布」。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/01-home-light.png" alt="首页仪表盘浅色模式" />
      <br />
      <sub><strong>首页 · 浅色仪表盘</strong><br />今日进度、快捷入口、四平台热榜与创作动态</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/02-home-dark.png" alt="首页仪表盘深色模式" />
      <br />
      <sub><strong>首页 · 深色仪表盘</strong><br />深色主题下的今日进度、热榜与创作动态</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/09-huabu.png" alt="无限画布的视频工作流、连线与视频预览" />
      <br />
      <sub><strong>无限画布 · 从灵感到成片</strong><br />便签、AI 文本、AI 图片、AI 视频、视频裁剪与视频合成</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/04-paiban.png" alt="新媒体排版编辑区与公众号预览" />
      <br />
      <sub><strong>新媒体排版 · 公众号实时预览</strong><br />示例文章、微信风格工具栏与「纸墨」主题预览</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/03-rili.png" alt="营销日历的节点倒计时、节日卡片与行业筛选" />
      <br />
      <sub><strong>营销日历 · 节点倒计时</strong><br />节日卡片、预热建议、行业与时间筛选</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/05-xuanti.png" alt="选题工作区的四平台热榜" />
      <br />
      <sub><strong>选题 · 四平台热榜</strong><br />抖音、小红书、微博和知乎热榜，一键采集至选题表</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/10-chuangyi.png" alt="借势工作台的四张方向卡和流式输出" />
      <br />
      <sub><strong>借势 · 方向选择与流式生成</strong><br />结合参考内容生成四个方向，选定后实时输出文案</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/06-xigao.png" alt="改写分镜脚本、可编辑标题与去做视频按钮" />
      <br />
      <sub><strong>改写工作台 · 视频分镜</strong><br />分镜表、可编辑的建议标题，点击「去做视频」进入画布</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/07-sucai.png" alt="本地素材库统计概览" />
      <br />
      <sub><strong>本地素材库 · 分类与统计概览</strong><br />选题 / 借势 / 改写 / 排版 / 图片，查看今日更新与近期文件</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/08-settings.png" alt="设置页的五项 AI 模型能力与本机运行环境状态" />
      <br />
      <sub><strong>设置 · 五大 AI 能力</strong><br />分别配置文字改写、图片识别、视频识别、图片生成和视频生成的模型</sub>
    </td>
  </tr>
</table>

---

## v1.x → v3.2 原生架构进化

| 对比维度 | v1.x（`v1-electron`） | v3.2.0（Rust + Tauri 2） |
| :--- | :--- | :--- |
| **安装包体积** | 约 1.32 GB（包含应用和 Python 环境） | **macOS 约 10 MB / Windows 约 5 MB，体积缩减 99%+** |
| **外部运行时** | 捆绑 Python、Playwright 和外部工具 | **零 Python、零 Playwright**，按功能复用本机浏览器和 FFmpeg |
| **交互与 AI 响应** | 生成后一次性显示结果 | 借势、改写和 AI 排版等支持流式输出，侧边栏可折叠 |
| **AI 视频与无限画布** | — | 7 大节点、海报分层拼装、三模式 AI 搭流与原地优化、Wan 3.0 多图参考、FFmpeg 裁剪合成和跨页后台执行 |
| **平台搜索与媒体解析** | 依赖外部采集与下载工具 | 纯 Rust CDP 搜索与登录态复用、抖音无水印视频及小红书图文下载、FFmpeg 抽帧 |
| **公众号排版与营销日历** | — | 38 套主题、原生富文本「复制到公众号」、2026–2028 营销日历 |
| **密钥存储** | 历史配置存储 | macOS 本地 AES-256-GCM 加密，配置文件权限 `0600`。Windows 优先使用系统凭据管理器。 |
| **自动更新** | 单源更新提示 | 阿里云 OSS、Cloudflare R2、GitHub Releases 三源，更新包签名校验及版本说明弹窗 |

包体沿用仓库文档的历史估算，实际大小以对应发布资产为准。 [GitHub Releases](https://github.com/weiweidounai0131/AI-newmedia-workbench/releases/latest)

---

## 核心功能一览

侧边栏依次提供「首页」「营销日历」「内容」「画布」「素材库」「设置」。「内容」是可折叠分组，包含「选题」「借势」「改写」「提示词」「出图」「排版」。

- **公众号图文**　从日历或选题找切入点，通过借势或改写得到正文，生成配图后进入排版，预览并「复制到公众号」。
- **短视频**　在改写中确认识别结果并生成分镜脚本，点击「去做视频」进入画布的「AI 搭流」，生成分镜视频后裁剪、合成并导出 MP4。

### 1. 首页

- 查看当日创作进度、待办引导、快捷入口和创作动态。
- 预览抖音、小红书、微博和知乎的热榜前三，点击跳转查看来源或进入选题。首页支持深浅色界面及 Magnetic Filings 磁感微指针动效。

### 2. 营销日历

- 内置 **2026–2028 年**公历与农历营销节点，显示下一个节点的倒计时与预热建议。
- 可按节日关键词、行业和时间范围筛选，支持「30 天内」「90 天内」「一年内」「全部」。

### 3. 选题

- **四平台热榜**　覆盖抖音、小红书、微博和知乎，每个平台最多展示 20 条，使用 60s API 与 UAPIS 双源并按小时缓存。
- **主动搜索**　支持抖音、小红书，通过 Rust CDP 复用本机浏览器和平台登录态，提供冷却提醒与按需验证窗口。
- **选题表**　采集或采用的结果进入当日「选题表」，可打开原文、「导出 Excel」或「存素材库」。

### 4. 借势

- **内容导入**　从「选题表」或「素材库」取材，也可提供参考链接、正文、本地文稿、图片或视频。本地图片和视频先预览，再点「确认并识别图片」或「确认并识别视频」。
- **从方向到内容**　结合品牌、产品或传播信息生成四个借势方向，选择其一后流式生成内容，可继续「AI 优化」「去排版」或「导出 Word」。「存素材库」会同步写入「借势表」。

### 5. 改写

- **来源识别**　支持粘贴正文、导入本地文稿和素材库，以及抖音视频、小红书图文分享链接。Rust 下载器将抖音无水印视频或小红书图文保存至改写素材缓存目录，抖音视频可用 FFmpeg 抽帧识别。选择本地图片或视频时，先预览再确认识别。
- **图文与分镜分流**　确认识别内容、填写要求后，AI 流式输出图文或视频分镜脚本。图文可「去排版」或「导出 Word」，分镜可「去做视频」直达画布的「AI 搭流」，也可「导出 Excel」。
- **标题与复用**　AI 生成的建议标题可在结果栏编辑。点击「存素材库」时，文件和「改写表」记录沿用同一标题。

### 6. 提示词与出图

- **提示词生成**　从「借势表」「改写表」「素材库」或「本地导入」带入内容，生成可编辑的文字文案和 1–9 张配图提示词。「确认并出图」带入第一张提示词，其余保留在当前页面。
- **出图**　按提示词生成图片，可添加一张参考图、选择尺寸和质量，并用「AI 优化」按修改意见重新生成。结果支持「下载」「存素材库」及「用于排版」。
- **分层精修**　点击出图页顶部的「前往画布」，即可进入无限画布，分别排布背景、Logo 和文案。
- **多协议与本机 CLI**　支持 OpenAI Images API 的生成与参考图编辑，可按接口响应回退到对话式生图，也可选 OpenAI Responses、Anthropic Messages、Google Gemini 或本机 Codex CLI。

### 7. 新媒体排版

- **主题、容器与预览**　提供 **38 套公众号主题**和 **14 种语义容器**，可插入引言、提示框、步骤卡、时间线、对比卡等内容，支持「手机」「宽屏」「暗夜」预览。
- **AI 排版与手动编辑**　可选择主题或「AI 自由设计」，设定「原稿保真」或「轻润色节奏」。微信风格工具栏支持字体字号、字色、高亮、对齐与间距、撤销重做，以及从本地或素材库插图。
- **系统级富文本剪贴板**　点击「复制到公众号」会写入系统剪贴板，macOS 使用 HTML、RTFD 和 RTF，Windows 使用 CF_HTML。目标编辑器会按其支持的格式粘贴样式和配图，也可「导出 HTML」或「存素材库」。

### 8. 无限画布

- **7 大节点**　从空白画布开始，像在 ComfyUI 中一样拖拽连线，组合「便签」「AI 文本」「AI 图片」「图片拼装（`compose`）」「AI 视频」「视频裁剪」「视频合成」。可在本机保存多份画布，顶栏「⋯」菜单支持重命名、JSON 导入与导出、删除。
- **AI 搭流**　可选「自动判断」「短视频」「海报拼装」，新建画布或追加到当前画布。描述海报主题、画幅和素材，AI 会为单张海报或系列封面拆分图层，推荐初始坐标，每张封面对应一个拼装节点。短视频模式结合脚本与参考素材提炼画风，整理人物、场景和道具，逐镜组织定妆图、首帧与分镜视频。
- **Figma 式排版画板**　把背景、Logo、主副标题分别接入「图片拼装」，点击预览图或空白预览框即可展开画板。拖动、缩放和旋转时可查看悬浮坐标 HUD，借助画布和图层的边缘、中心参考线智能吸附。放大舞台检查细节，或在右栏切换 `px` / `%` 精确输入位置和尺寸。
- **PS 风格图层栈**　按住带图片缩略图或 T 字标的卡片上下拖动即可改层序。眼睛和锁头控制显隐与锁定。选中图片可一键铺满底图，或按纯色容差快速去背。文字可调字体、字重、行距、字距、描边、阴影和圆角底色。
- **复用版式**　上游节点换图或改文案后保留原图层的位置与样式。完成排版后可导出高清 PNG、存素材库，或连入下游节点用作参考图或视频首帧。
- **AI 优化当前画布**　用自然语言原地增删改节点和连线。保留原 ID 的节点可沿用已生成的文本、图片、视频及裁剪或合成结果。
- **Wan 3.0 多图直链传递**　自行配置 Orbis AI 通道后，视频节点从上游获取首帧及关联定妆图，可补充公网参考图。每次最多提交 **10 张参考图（含首帧）**。待转换的本地图会按需压缩并传至第三方临时图床，再以公网直链随 `input_images` 提交。节点支持 2–15 秒、比例、分辨率和音频开关。
- **视频裁剪与成片**　「视频裁剪」用 FFmpeg 按起止秒数保留片段，也可输入文字要求，在需要判断画面时抽帧交由视频识别模型。「视频合成」节点默认名为「完整成片合成」，标记为「最终出口」，支持镜头调序、移除、硬切或淡入淡出，并可画布内播放及「导出 MP4」。
- **一键执行**　按连线依赖顺序逐个运行待处理节点，复用已有结果并显示当前步骤。切换到其他页面时，单节点任务和工作流继续在后台运行。返回画布即可查看最新进度和结果，也可点击「停止」中止后续步骤。
- **自动保存与图片独立存储**　编辑自动保存，节点产出后立即保存。桌面端将新生成或上传的图片和拼装结果独立保存到 `canvas_assets/`，画布 JSON 只需记录本地路径，仍兼容旧画布内嵌的图片。跨设备迁移时请同时保留图片文件并检查路径。

### 9. 本地素材库

- **分类与统计**　同步展示用户指定目录中的真实文件，按选题、借势、改写、排版和图片查看数量、今日更新、磁盘占用和近期文件。支持图片预览、打开文件及在系统文件夹中定位。
- **导入与复用**　各页面按功能提供「选题表」「借势表」「改写表」「素材库」或「本地导入」。素材库选择弹窗用左侧目录树展示分类与文件数，支持按当前目录文件名搜索。

---

## AI 能力与多协议支持矩阵

全新安装零预置模型，首次打开时五项能力均未配置。已有用户保留原有设置。可在「设置 → AI模型设置」中独立配置 **五大能力槽位**。按需添加供应商、填写 API 根地址，获取模型列表、手填模型 ID 并验证连接。实际可用能力取决于供应商接口与所选模型。

| 能力槽位 | OpenAI Chat Completions | OpenAI Responses | Anthropic Messages | Google Gemini | 本机 Codex CLI | 本机 Claude CLI | 视频生成协议 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **文字改写** | ✓ | ✓ | ✓ | — | ✓ | ✓ | — |
| **图片识别** | ✓ | ✓ | ✓ | — | ✓ | ✓ | — |
| **视频识别** | ✓ | ✓ | ✓ | — | ✓ | ✓ | — |
| **图片生成** | ✓（含 Images API 与对话回退） | ✓ | ✓ | ✓ | ✓ | — | — |
| **视频生成** | — | — | — | — | — | — | Orbis AI 异步任务（Wan 3.0）、火山方舟原生视频协议（Seedance）、即梦 / 通用视频中转 |

- **本机 CLI**　检测到 Codex CLI 或 Claude CLI 时，会在适用槽位列出本机选项，默认未验证。点击「验证」后发起实时连通性测试，通过后标记为「已验证」。
- **智能网络代理分流**　远端 AI 请求由 Rust 代理发出，可读取环境变量与系统代理配置。本机回环 AI 网关与本地 CDP 连接直连，抖音和小红书下载器的 HTTP 请求独立直连。
- **本机环境与目录**　首次启动引导检测浏览器、FFmpeg 和 AI CLI，可按需选择「素材库根目录」及「改写素材缓存目录」。也可通过「设置」管理平台登录状态与各目录。

---

## 下载与安装

当前代码版本为 **v3.2.0**。在发布页按系统和架构选择安装包，以下文件名来自仓库 CI 的打包规则。 [GitHub Releases](https://github.com/weiweidounai0131/AI-newmedia-workbench/releases/latest)

| 平台 | 安装包文件 | 说明 |
| :--- | :--- | :--- |
| **macOS 11+（Apple Silicon）** | `AI-newmedia-workbench_3.2.0_aarch64.dmg` | 打开镜像，将应用拖入「应用程序」。 [首次安装必看说明](./src-tauri/resources/首次安装必看说明.txt) |
| **Windows（x64）** | `AI-newmedia-workbench_3.2.0_x64-setup.exe` | 运行 NSIS 安装向导，按当前用户安装。 |

### 安装注意事项

1. **macOS 首次打开**　如果从发布页获取的应用提示「无法验证开发者」，可按镜像内说明从「系统设置 → 隐私与安全性」放行，或在将应用拖入「应用程序」后按说明执行。

   ```bash
   xattr -cr /Applications/AI新媒体工作台.app
   ```

2. **FFmpeg**　「改写」中的抖音视频抽帧识别，以及「无限画布」中的视频裁剪、合成，需要本机 FFmpeg。macOS 可运行 `brew install ffmpeg`，首次启动引导会显示检测状态。 [FFmpeg](https://ffmpeg.org/)
3. **三源签名更新**　自动检查及「设置 → 软件更新 → 检查更新」使用阿里云 OSS、Cloudflare R2、GitHub Releases 三个更新源。发现新版时显示更新说明，可选「不再提醒」「稍后」「更新」。应用校验更新包签名，安装完成后重启。版本标签触发双平台正式发布，CI 生成安装包和含更新包签名的 `latest.json`。 [发布工作流](./.github/workflows/ci-build.yml)

---

## 本地开发与构建

### 前置环境

- **Node.js 22**，与 CI 一致。
- **Rust stable**，项目采用 Rust 2021 edition。
- 对应操作系统的桌面构建依赖。 [Tauri 2 前置依赖](https://v2.tauri.app/start/prerequisites/)

### 常用命令

```bash
git clone https://github.com/weiweidounai0131/AI-newmedia-workbench.git
cd AI-newmedia-workbench

npm install --legacy-peer-deps
npm run typecheck
npm run build
cargo test --manifest-path src-tauri/Cargo.toml

# 启动桌面开发模式
npm run tauri:dev

# 构建当前平台安装包与更新产物
npm run tauri:build
```

依赖安装沿用 CI 的 `--legacy-peer-deps`。默认打包配置启用了签名更新产物，仅构建本机安装包时可临时关闭该选项。以下为 macOS 终端示例。

```bash
npm run tauri:build -- --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

### 项目目录概览

前端采用 React 18、TypeScript、Vite、HeroUI、Tailwind CSS、Motion 与 React Flow。桌面端采用 Tauri 2 和 Rust，由 Tokio、reqwest 和系统 API 提供网络、文件与媒体能力。

```text
.
├── src/
│   ├── App.tsx                           # 导航、工作区切换与更新检查
│   ├── views/                            # 首页、日历、内容、画布、素材库与设置
│   │   └── Huabu.tsx                     # 节点画布、连线与排版入口
│   ├── store/canvasRuntime.ts             # 跨页工作流执行与自动保存
│   ├── lib/canvasCompose.ts               # 图层排版和高清合成
│   ├── components/
│   │   ├── CanvasComposeEditorModal.tsx  # 拖拽画板与图层栈
│   │   ├── CanvasAiAssistModal.tsx        # AI 搭流与现有画布优化
│   │   ├── ImportModals.tsx              # 选题表和记录导入、素材库目录树
│   │   ├── FirstRunWizard.tsx            # 本机环境与目录引导
│   │   └── UpdateModal.tsx               # 更新说明与安装进度
│   ├── api/                              # Tauri IPC 与事件监听
│   ├── motion/                           # 界面动效与首页磁感微指针
│   └── store/appStore.ts                  # 跨工作区状态
├── src-tauri/
│   ├── tauri.conf.json                   # 桌面打包与更新源
│   └── src/
│       ├── lib.rs                        # Tauri 命令注册与插件
│       ├── commands/
│       │   └── canvas.rs                 # 搭流、生成、裁剪与合成命令
│       ├── core/
│       │   ├── ai_proxy.rs               # 多协议 AI 代理与视频任务
│       │   └── canvas.rs                 # 本地多画布持久化
│       ├── cdp/                          # 浏览器会话、登录和主动搜索
│       └── downloader/                  # 平台链接解析、媒体下载与抽帧
└── docs/screenshots/                     # README 界面截图
```

---

## 上游项目与开源致谢

### 数据源与采集解析参考

| 项目 / 服务 | 仓库 / 官网 | 在本项目中的作用与关联 |
| :--- | :--- | :--- |
| **60s API** | [vikiboss/60s](https://github.com/vikiboss/60s) | 抖音、小红书、微博和知乎的主热榜数据源 |
| **UAPIS** | [uapis.cn](https://uapis.cn/) | 四平台热榜的备用数据源 |
| **MediaCrawler** | [NanmiCoder/MediaCrawler](https://github.com/NanmiCoder/MediaCrawler) | 旧版集成的采集工具，现有 Rust CDP 搜索参考其平台接入方式 |
| **wechat-mp-tools** | [x554960766/wechat-mp-tools](https://github.com/x554960766/wechat-mp-tools) | 旧版集成的链接解析工具，现有 Rust 下载器参考其多级解析与本地素材保存流程 |
| **FFmpeg** | [FFmpeg/FFmpeg](https://github.com/FFmpeg/FFmpeg) | 抖音视频关键帧提取、画布的 AI 裁剪抽帧、本地裁剪与成片合成 |
| **OpenAI Codex CLI** | [openai/codex](https://github.com/openai/codex) | 可选的本机文字、视觉识别和图片生成通道 |
| **xiaohu-wechat-format** | [xiaohuailabs/xiaohu-wechat-format](https://github.com/xiaohuailabs/xiaohu-wechat-format) | 38 套主题、语义容器和微信兼容 HTML 排版参考（MIT） |
| **Moment Calendar** | [Sherman-shop/moment-calendar](https://github.com/Sherman-shop/moment-calendar) | 2026–2028 年营销节点数据和倒计时筛选交互参考（MIT） |

### 桌面框架、前端界面与动效

| 项目 | 仓库 / 官网 | 作用 |
| :--- | :--- | :--- |
| **Tauri 2** | [tauri-apps/tauri](https://github.com/tauri-apps/tauri) | 桌面容器、系统对话框、URL 打开与签名更新 |
| **HeroUI** | [heroui-inc/heroui](https://github.com/heroui-inc/heroui) | React 界面组件 |
| **Motion** | [motiondivision/motion](https://github.com/motiondivision/motion) · [Magnetic Filings](https://motion.dev/examples/react-magnetic-filings) | 界面弹簧动效及首页磁感微指针的交互参考 |
| **React / Vite / Tailwind CSS** | [React](https://github.com/facebook/react) · [Vite](https://github.com/vitejs/vite) · [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) | 前端渲染、构建与样式 |
| **Konva / react-konva** | [Konva](https://github.com/konvajs/konva) · [react-konva](https://github.com/konvajs/react-konva) | 图片拼装的交互舞台、图层变换与高清渲染 |
| **React Flow（`@xyflow/react`）** | [xyflow/xyflow](https://github.com/xyflow/xyflow) | 无限画布的节点、连线、视图与交互 |

### Rust 核心生态依赖

- **Tokio 与 tokio-tungstenite** 提供异步运行时与 CDP WebSocket 通信。 [Tokio](https://github.com/tokio-rs/tokio) · [tokio-tungstenite](https://github.com/snapview/tokio-tungstenite)
- **reqwest** 提供基于 Rustls 的异步 HTTP、SSE 和代理分流。 [reqwest](https://github.com/seanmonstar/reqwest)
- **RustCrypto 与 keyring-rs** 提供 AES-GCM、scrypt 和系统凭据存储能力。 [RustCrypto](https://github.com/RustCrypto/AEADs) · [keyring-rs](https://github.com/open-source-credentials/keyring-rs)
- **rust_xlsxwriter 与 zip-rs** 用于 Excel 导出与 OOXML Word 文档读写。 [rust_xlsxwriter](https://github.com/jmcnamara/rust_xlsxwriter) · [zip-rs](https://github.com/zip-rs/zip2)

---

## 合规与免责声明

1. 本项目仅用于**个人学习、技术研究与内部内容创作效率提升**，严禁用于高频恶意采集、破坏平台正常运营或任何违反法律法规及第三方平台服务协议（ToS）的用途。
2. 平台登录态采集与链接解析功能内置冷却保护与风控提示，使用者需自行承担合规使用责任，并遵守素材授权要求。
3. 本软件不包含、亦不内置任何官方 API Key 或平台账号数据。AI 模型由用户自行配置或通过本机 CLI 接入。

---

<div align="center">
  <sub>如果这个项目对你的内容创作有帮助，欢迎点一颗 ⭐ Star 支持！</sub>
</div>
