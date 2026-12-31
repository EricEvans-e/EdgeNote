# EdgeNote 本机视频转笔记工具

这是 EdgeNote 的本机浏览器工作台：输入 B 站视频链接或 BV 号，优先读取字幕；字幕受限时可以导入 SRT/VTT/平台字幕 JSON、带时间戳 TXT 或本地媒体；随后使用本地 ASR（可选）和已配置的 OpenAI 兼容文本模型生成带时间定位的 Markdown 知识笔记。思维导图、内部结构图、工作过程图可以分别选择，图示同时保留 Mermaid 源码、SVG 与 PNG。

正文层级、图示分工和逻辑关系校验规则见[知识笔记与图示排版规则](docs/knowledge-note-layout.md)；模型接入、交互演示协议和跨模型质量门槛见[制作与接入标准](docs/model-independent-note-standard.md)。已有案例见[CPU、GPU、NPU 笔记](笔记/20261117-CPU-GPU-NPU/笔记.md)。

## 启动

首次准备依赖（PowerShell）：

需要 Python 3.11—3.13、uv、Node.js/npm，以及 PATH 内的 FFmpeg。图示渲染优先使用本机 Edge/Chrome；没有可用浏览器时，在 `apps/web` 运行 `npx playwright install chromium`。不安装系统常驻服务。

```powershell
uv sync
Set-Location apps\web
npm ci
npm run build
Set-Location ..\..
```

启动生产前端和本机 API：

在项目根目录双击 `启动EdgeNote.cmd`，或在同一目录打开 PowerShell 运行：

```powershell
& .\scripts\start-local.ps1
```

浏览器打开 `http://127.0.0.1:8765/`。开发前端可以运行： 若 8765 已占用，生产模式可以执行 `& .\scripts\start-local.ps1 -Port 8767`，再打开 `http://127.0.0.1:8767/`；工作台验收命令对应为 `node apps/web/scripts/qa-local.mjs 8767`。

```powershell
& .\scripts\start-local.ps1 -DevFrontend
```

此时浏览器打开 `http://127.0.0.1:5173/`，API 仍由 `8765` 提供。生产模式不需要单独启动 Vite。

默认工作区为项目根目录，`EDGENOTE_WORKSPACE` 可指定其他工作区。`EDGENOTE_BASE_URL` 与 `EDGENOTE_MODEL` 只提供初值，已有设置优先；`EDGENOTE_API_KEY` 是本次服务进程的密钥来源之一。`EDGENOTE_BROWSER_PATH` 指向生成 SVG 与 PNG 所用的浏览器可执行文件。

## 模型设置

换模型前可打开[跨模型执行手册](docs/workflow/model-playbook.md)。运行 `.venv\Scripts\python.exe -X utf8 scripts\note-rules.py` 即可离线核对参考响应。导出规则包时会从运行代码读取五个阶段的实际指令与 Schema，附带[六组试跑材料和评分表](docs/workflow/model-trials.md)。

打开页面的“连接与设置”，选择 `Responses` 或 `Chat Completions`，填写 OpenAI 兼容服务地址、模型名和 API key。服务地址填根地址时，程序自动使用 `/v1/responses` 或 `/v1/chat/completions`；如果已经填写 `/v1`，不会重复追加。高级模型选项可设置推理强度；`default` 使用服务默认值，其余档位仅在所选模型和接口支持时生效。

API key 不会返回给前端、不写入笔记或日志；开启持久保存时使用 Windows 系统凭据存储。未配置 key 时可以打开已有案例和测试导入链，但无法调用模型生成新知识笔记。

默认启用流式与严格结构化输出。高级设置可调整协议兼容、单次超时、上下文及输出上限；填写更大上下文不会改变服务实际支持的能力。服务不支持严格结构化输出时，可选择一次格式协商回退；不会自动更换服务、模型或凭据。

正文按连续字幕批次完整展开并保存检查点，模型不会用一篇摘要替代已完成正文。图示逐张生成与校验；失败时正文仍可阅读、导出，并可在图示页单独补全。自由编辑正文会标注人工修订、证据待复核，并停用自动补图，避免旧的结构化笔记重新引入已删除内容；现有图仍可编辑 Mermaid 源码、重新渲染和导出。仅修改图源码不会触发这个限制；补充新的字幕或媒体材料会开始新的处理修订并清除旧正文修订标记。

正文层级、思维导图、关系图和流程图的生成提示与人工排版验收规则见 [知识笔记与图示排版规则](docs/knowledge-note-layout.md)。

### 手绘教学配图

在已完成笔记正文页的“手绘配图”区选择章节，可补充构图说明，也可选择笔记已归档的视频关键帧或本地上传 PNG/JPEG/WebP 参考图。点击“生成预览”后，EdgeNote 本机服务调用独立的 ImageGen 图片模型生成无文字手绘底图；服务不会自动读取或发送整段视频、音频，也不会在视频处理期间自动生图。所选参考图片会随本次生成请求发送到图片服务。

图片服务配置读取自 `C:\Users\<user>\.codex\imagegen\settings.json` 中的 `base_url`、`apikey`、`model`、`preview_directory` 和 `final_directory`。请使用 ImageGen 技能的配置流程设置，不要把图片密钥填入文本模型 API Key，也不要将明文密钥放入项目、环境变量、笔记或导出包。API Key 仅由本机服务端读取；浏览器状态接口、任务数据库、日志、Markdown、ZIP、归档 manifest 均不包含密钥。

生成图只表达所选章节来源主张中的关系，不渲染公式、中文、数字或来源文字。自动整理正文仅使用该节已校验的来源主张、解释和推导类主张生成画面，注释则列出全部支持它的字幕片段。正文人工修订后，只使用当前 Markdown 章节中明确链接到现有字幕 ID 的当前段落，绝不读取旧结构化主张，字幕时间按本机原字幕边界重新计算；人工修订的证据待复核状态保持不变。你可以选择“不采用，重新生成”以试另一张；临时图片会留在配置的预览目录。只有点击“加入笔记”后，图片才移动到配置的最终图片目录、复制到任务资产、写入对应章节的新修订并进入 ZIP/归档。服务请求失败或配置缺失时现有笔记与 Mermaid 图仍然可用。

## 精读与演示

阅读导航按知识点展示主节和子节。Markdown 标题可以写成 `知识点名称｜具体问题`，目录显示名称，正文保留完整问题。详见[跨模型命名规则](docs/workflow/model-playbook.md#阅读导航先给出知识点名称)。

新版阅读器把实验放在对应知识点旁。可点击导图分支查正文和出处，在结构图切换「全图概览」与「沿节点探索」。勾选分步演示后，模型可按[实验协议](docs/model-independent-note-standard.md#53-可复算实验协议-v1)提交相邻合并、独立重试、Q 值更新、阈值判断、RoPE 平移、门控预算与键值共享的输入。程序校验并重算，条件不足时保留定性讲解。

在图解浏览里展开「分镜与复核」，搜索图名、步骤和已引用配图。在新动效里拖动进度、调整参数后选择「标记当前画面」。意见按修订保存在浏览器，点击记录定位，导出 JSON 后可交接。具体方法见[动效手册](docs/workflow/motion-playbook.md)。

从顶部「新建笔记」粘贴 B 站链接或 BV 号，展开生成选项选择笔记深度，按需勾选思维导图、结构图和分步演示。默认选中这三项。字幕足够时，无需下载视频。处理较长的课程时，服务先校验每批的主张和引文，再尝试按全篇主题编排。编排不完整时保留原有章节。

- 「知识库」按正文、标题或作者搜索。首页按日期合并展示任务与归档，最多六项；「知识任务」在全部和已完成筛选下另列归档，可按标题或作者查询。归档不计入任务总数。
- 阅读时可在目录定位章节、调整字号、点击时间查看字幕上下文。可定位到原片的片段会显示 B 站回看入口。
- 从标题下方或正文插图旁的「进入图解」打开图解浏览。用侧栏或上一张、下一张切换，放大后保留当前步骤。「返回阅读」回到原位置，「回到对应章节」定位正文中的图示或演示。
- 思维导图可在「知识全景」中聚焦一个分支，或选「逐层探索」展开更多层级。结构图与流程图可选中单元，沿带标签的连线检查上下游和可用的字幕依据。过程图有有效示例和步骤时，可播放、暂停和逐步查看。演示获得焦点后支持左右方向键。
- FlashAttention 案例增加了分块数据流和在线 Softmax 双块演算。CPU、GPU 与 NPU 案例展示四个线程分别判断和合并。通用演示按笔记实际返回的组件、关系、步骤和数据生成。缺少依据时可保留正文，单独补图。
- 编辑时，可用 math 或 latex 代码块输入公式。阅读器使用浏览器原生 MathML 排版，解析失败时保留源码。

## 复用图解风格

以 [FlashAttention 笔记](笔记/20261125-FlashAttention-显存与速度优化机制/笔记.md) 为例，知识全景展示可点击的主分支，逐层探索可查看已绑定的来源，原始导图可放大。换模型时照常选择思维导图，无需把颜色、尺寸和 SVG 代码写入模型提示词。模型按[内容规范](docs/knowledge-note-layout.md)生成有依据的树，统一渲染器处理编号、换行、两栏布局和导出。

旧的手绘或专属插图保留原资产。通用渲染器不会从主题名称编造数值或专用动画；蒹葭实验是为这一课设计的可调数值示例。已有任务重新渲染思维导图时使用当前版式；先前导出的离线文件不会自行更新。

## 保存和导出

- 「离线 HTML」保存单个可交互文件。正文、已引用图片、字幕和可用的分步演示均内嵌其中。用浏览器打开，无需启动服务或提供任何本地视频。点击外部资料或跳转到原片时需要联网。归档之前的旧文件如缺少演示步骤，仅提供已有图示。

- 运行数据库、草稿、原始接收材料及转写检查点：`.edgenote/`。ASR 模型共用 `.edgenote/models/`。
- `Markdown` 导出为正文；`ZIP` 默认包含正文、图示、字幕及安全元数据，原音视频的遗漏会列在清单中。API 参数 `include_originals=true` 可显式包含音视频。
- “归档”保留全部原材料与 SHA256，将正式笔记保存至 `笔记/<条目ID>/`，来源保存至 `原始资料/<条目ID>/`，并更新 `索引.md`。相同 BVID+cid 关联已有条目，同名与修订不覆盖旧内容。
- 来源片段页可下载任务原始文件。ZIP/归档内使用相对资源链接，可以离开网页阅读。

## 处理边界

- 平台字幕、媒体和登录状态是独立结果。字幕接口返回 `need_login_subtitle` 时，页面显示需要登录；若明确开启本地转写，可尝试获取有访问权限的音轨。音轨不可访问时等待导入，不绕过访问限制，不把空字幕列表误判成无字幕。
- 识别视频后可以选择可用字幕轨，默认优先中文。人工指定的轨道失效或下载失败时明确提示，不悄悄改用另一语言或转写。
- 本机 ASR 使用 faster-whisper CPU `int8`，按 5 分钟块保存恢复点；首次选择模型可能需要下载模型文件。
- 导入完整原视频或已知起点片段时，时间可以映射回原视频；没有确认偏移的剪辑片段只显示本地时间，不生成错误的原视频跳转。
- 证据类型保留在结构化数据中。阅读页直接呈现结论、条件与出处，画面检查范围见来源信息。
- 首页两篇精选图解打开对应只读条目。知识库按 `笔记/<条目ID>/笔记.md` 扫描；只把 HTML 放入文件夹不会建立条目。`manifest.json` 可补充交互数据和来源。重新下载 HTML 才能获得更新后的阅读器。

## 验证

后端：

```powershell
.venv\Scripts\python.exe -m pytest -q
```

前端：

```powershell
Set-Location apps\web
npm test
npm run typecheck
npm run build
Set-Location ..\..
```

当前实现已覆盖字幕解析、B 站输入和分 P、任务恢复、模型协议、证据校验、Markdown/ZIP 导出、归档去重和 Mermaid 安全渲染。无字幕自动链的实际验收记录位于 `.edgenote/no-subtitle-validation/validation.json`；访问 B 站字幕、媒体下载和文本模型仍受平台权限、网络和服务配置影响，失败时保留已取得材料并提供导入/重试路径。

正在生成的任务可取消，服务重启后可从已保存的批次恢复。对自动转写的专业术语仍需核对原音。默认优先使用平台字幕；仅在允许本地转写且满足采集条件时启用 ASR，默认模型为 small、CPU int8。

### 如何验证交互与离线导出

在项目根目录执行。前两条无需运行服务或调用模型。第三条检查运行中的本机工作台，按本机是否具备 CPU 归档及 `.edgenote/full-validation-id.txt` 指定的完整任务分别报告结果。离线检查默认使用 Chrome，工作台检查默认使用 Edge。只有一个浏览器时，在当前 PowerShell 会话设置 `$env:EDGENOTE_BROWSER = 'msedge'` 或 `$env:EDGENOTE_BROWSER = 'chrome'`。

```powershell
.venv\Scripts\python.exe -X utf8 scripts\note-rules.py --zip .edgenote\EdgeNote-rules-v23.zip --html .edgenote\EdgeNote-example-v23.html
node apps/web/scripts/qa-reading.mjs ".edgenote/EdgeNote-example-v23.html"
node apps/web/scripts/qa-local.mjs
```

离线检查只接受本机生成、来源可信的 EdgeNote 单文件。输出位置、断网与窄屏验收见[可视化工作流](docs/visual-learning-plan.md)。如果结构图正常但实验缺失，先检查过程图的 `experiments`、片段引用与修订标志，再按[模型执行手册](docs/workflow/model-playbook.md)复算。
