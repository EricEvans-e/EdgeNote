# EdgeNote 工作流与系统结构

接入新模型时请先读[跨模型执行手册](model-playbook.md)，再用[六组试跑材料](model-trials.md)核对证据、流程和交付结果。

2026-12-15 · 依据当前工作区源码整理。八个职责模块共用一个浏览器入口、本机 API 与单个后台任务消费者。

[打开独立交互说明](index.html) · [流程图源文件](flow.mmd) · [结构图源文件](architecture.mmd)

## 任务流程

![任务流程](flow.svg)

## 系统结构

![系统结构](architecture.svg)

## 八个职责模块

### 01 浏览器工作台：选择材料、追踪进度、阅读与编辑

新建页接受链接、BV 号、分享文字或文件。可先识别标题、分 P 与字幕轨，再提交；预识别不是创建任务的前提。网页默认标准深度、三种图全选、本地转写关闭。

存在活跃任务时，前端首次约 1.8 秒后刷新，之后每轮完成再等约 2.2 秒。浏览器轮询任务和健康状态，模型流式响应由后端消费。关闭页面并不会取消任务，前提是服务仍在运行。

源码：[NewTask.tsx:28](../../apps/web/src/NewTask.tsx) · [App.tsx:114](../../apps/web/src/App.tsx) · [JobDetail.tsx:92](../../apps/web/src/JobDetail.tsx) · [api.ts:29](../../apps/web/src/api.ts)

### 02 本机 API 与设置：接收请求，区分同步操作和排队作业

FastAPI 默认监听 127.0.0.1:8765，同时提供生产网页和 /api。POST /api/resolve 是可选预览；POST /api/jobs 校验选项、登记任务、保存上传材料并排队。字幕上限 8 MB，单个上传文件上限 500 MB。

非敏感设置写入 .edgenote/settings.json。文本密钥可放系统凭据存储，B 站 Cookie 仅留在服务内存。图像服务使用独立配置。Worker 领取任务时复制当前设置，改配置不会让在跑的任务中途换模型。

源码：[app.py:93](../../apps/server/edgenote/app.py) · [app.py:245](../../apps/server/edgenote/app.py) · [settings.py:14](../../apps/server/edgenote/settings.py) · [app.py:712](../../apps/server/edgenote/app.py)

### 03 任务调度与持久化：SQLite 作队列，单个 Worker 领取任务

同一工作区通过 worker.lock 限制后台消费者。SQLite 使用 WAL；jobs 表保存状态与任务 JSON，meta 记录心跳。Worker 空闲时约每 0.5 秒查一次队列，按创建顺序取一条任务。

领取时事务内写入 running 和新的 run_id。进度与结果写回要同时匹配任务状态和 run_id，避免过期执行覆盖新结果。服务重启会把遗留 running 标为 interrupted，等待用户恢复。

源码：[store.py:20](../../apps/server/edgenote/store.py) · [store.py:81](../../apps/server/edgenote/store.py) · [store.py:96](../../apps/server/edgenote/store.py) · [worker.py:243](../../apps/server/edgenote/worker.py)

### 04 来源采集与时间轴：把不同来源统一成带时间的片段

链接任务先取元数据与字幕。只有未指定字幕轨、错误是 no_subtitle 或 needs_login，且用户允许 ASR 时才尝试拉取可访问音轨。上传的字幕优先解析，上传媒体在本机转写。已有 segments 的恢复任务跳过重复提取。

FFmpeg 处理音频，faster-whisper 以 5 分钟为核心分段，边界各带最多 2.5 秒上下文。映射分原片、本地、起点偏移三种；仅已映射的片段可精确回跳。写入 transcript.json、片段列表及覆盖信息。常规任务标记 visuals_read=false。

源码：[worker.py:46](../../apps/server/edgenote/worker.py) · [acquisition.py:209](../../apps/server/edgenote/acquisition.py) · [acquisition.py:307](../../apps/server/edgenote/acquisition.py) · [acquisition.py:752](../../apps/server/edgenote/acquisition.py) · [worker.py:116](../../apps/server/edgenote/worker.py)

### 05 正文生成与证据校验：按批写正文，用原始片段核对主张

文本模型接收精选元数据及片段 ID、起止时间、文字。分批受字符预算、上下文和片段数共同限制。每批生成章节、主张、证据、边界、标签和自测。来源主张需有逐字引文，程序校验片段归属和文本匹配，按原片段回填时间，并标记需复核的偏差。

多批先无损合并，再尝试按 claim_id 编排主题；同一主张必须恰好出现一次。编排失败保留已合并正文，单批跳过编排。body_ready 先写可读 Markdown。引用匹配只说明文字可追溯，不能证明结论正确。

源码：[notes.py:59](../../apps/server/edgenote/notes.py) · [notes.py:205](../../apps/server/edgenote/notes.py) · [notes.py:825](../../apps/server/edgenote/notes.py) · [notes_schema.py](../../apps/server/edgenote/notes_schema.py) · [notes_support.py](../../apps/server/edgenote/notes_support.py) · [notes_transport.py](../../apps/server/edgenote/notes_transport.py)

### 06 图示规划与渲染：模型选择内容，本机程序决定图形

按选中的图种逐张请求。思维导图取跨主题主张；结构图聚焦部件和关系；过程图优先同一实例的输入、动作和变化。节点靠 claim_refs 找回正文。模型返回结构化描述，程序校验连通性、引用及关系，再编译为受限 Mermaid。

本地 Node 与浏览器生成 SVG，并尝试生成 PNG。思维导图使用专门的双栏树布局，关系图使用 Mermaid。单张失败可保留正文。已有源码可直接重新渲染；要改变内容与关系才需要重新调用文本模型。

源码：[notes.py:646](../../apps/server/edgenote/notes.py) · [notes.py:733](../../apps/server/edgenote/notes.py) · [diagrams.py:40](../../apps/server/edgenote/diagrams.py) · [diagrams.py:227](../../apps/server/edgenote/diagrams.py) · [../../web/scripts/render-diagram.mjs](../../apps/server/edgenote/../../web/scripts/render-diagram.mjs) · [../../web/scripts/mindmap-layout.mjs](../../apps/server/edgenote/../../web/scripts/mindmap-layout.mjs)

### 07 交互阅读与人工修订：核对来源、修改正文、演示与配图

MarkdownView 处理目录、公式、表格、自测和时间链接。Atlas 切换图解；Visual 展开节点与主张。通用过程演示依赖有效步骤。VerseLab、QLab 和部分硬件演示属于按案例条件启用的前端组件，不是每条视频都会自动生成的仿真。

正文手改会保存旧版本、增加修订号并设置 body_edited，禁止根据旧主张自动补图。仅改图源码仍可重绘。章节配图由用户主动发起；可附所选参考图，先生成预览，确认后才加入笔记。未采用的预览原图保留。

源码：[Reader.tsx](../../apps/web/src/Reader.tsx) · [Atlas.tsx](../../apps/web/src/Atlas.tsx) · [FigureStage.tsx](../../apps/web/src/FigureStage.tsx) · [Visual.tsx](../../apps/web/src/Visual.tsx) · [Walkthrough.tsx](../../apps/web/src/Walkthrough.tsx) · [IllustrationPanel.tsx](../../apps/web/src/IllustrationPanel.tsx) · [../../server/edgenote/app.py:336](../../apps/web/src/../../server/edgenote/app.py)

### 08 导出、归档与知识库：把工作中的任务转为可携带或长期保存的成果

有 Markdown 即可请求下载。MD 只含正文与相对链接；HTML 内嵌阅读器、可用图片、片段和演示数据；ZIP 含正文、图示、清单和来源，默认省略原音视频。只读知识库入口提供 MD 和 HTML。

归档是独立操作。程序校验资产与原件、计算摘要、写临时目录和事务日志，再发布笔记与原始资料并更新索引。同修订重复归档复用路径，同名新条目加后缀，同 BVID 和 cid 关联。知识库扫描笔记目录，以 Markdown 为准。

源码：[app.py:685](../../apps/server/edgenote/app.py) · [reader.py:13](../../apps/server/edgenote/reader.py) · [artifacts.py:323](../../apps/server/edgenote/artifacts.py) · [artifacts.py:473](../../apps/server/edgenote/artifacts.py) · [library.py:15](../../apps/server/edgenote/library.py) · [library.py:54](../../apps/server/edgenote/library.py)

## 模型实际处理哪些材料

在当前工作区，保存的文本设置为 deepseek-ai/DeepSeek-V4.1-Flash，Chat Completions，开启流式和结构化输出；本地转写模型为 small。这是 2026-12-15 的设置快照，不代表所有旧任务的实际模型。

以 Q-Learning 为例：281 个片段，标准深度按每批最多 40 段及 12,000 字符预算试分，得到 8 批。若全部一次成功、多批编排能放入上下文、三种图全选且没有缓存，则为 8 次正文 + 1 次编排 + 3 次图描述 = 12 次文本模型调用。FlashAttention 的 621 段对应 16 + 1 + 3 = 20 次。这是对归档材料执行分批函数后的演算，不是历史请求日志。

速记、标准、深入默认分别最多 48、40、32 个片段一批，正文单次输出预算分别为 8,000、10,000、14,000 tokens，实际受模型设置和可用上下文限制。长片段可拆开。检查点命中、输入超限、格式协商、错误重试会改变实际请求数。单次模型处理默认允许一次重试。

每个片段有 segment_id、正文、起止毫秒和时间轴。一个知识主张 claim_id 可以引用多个片段，来源主张还必须附匹配原文的短引文。图节点通过 claim_refs 引用主张。点击图中有证据的节点时，就能沿着“节点 → 主张 → 片段 → 原片时间”反向查证。手改正文后，旧的引用关系不能自动视为仍然有效。

举例：若 s0023 的原始范围是 53,870–55,470 ms，模型写成 53,870–57,270 ms，程序在引文和片段匹配后用原始边界回填，并记录偏差。若引文根本不在该片段中，改时间也无法通过逐字校验。

## 状态、修订与恢复

| 状态 | 含义 | 下一步 |
| --- | --- | --- |
| uploading | 准备接收材料 | 创建任务记录，上传文件需先校验。上传失败时检查格式或大小。 |
| queued | 已排队 | 等待唯一的后台执行进程领取。若排队很久，先查看 /api/health 中的 worker_alive 和心跳。 |
| running | 处理中 | stage 才表示具体在识别、提取、转写、整理还是渲染。progress 是阶段估值，不代表准确剩余时间。 |
| waiting_input | 需要补充 | 常见于字幕不可用、模型未配置、时间轴不合法。调整设置后重试，或提交新的材料。 |
| failed | 本次执行失败 | 检查 error_code 与消息。模型返回不完整、引文错误等会有限重试，耗尽后需人工处理。 |
| interrupted | 服务中断 | 启动时发现上次仍在 running 的任务会转入此状态。手动恢复后再入队。 |
| cancelled | 已取消 | 停止继续写入本轮结果，已有材料仍保留。可按重试规则重新排队。 |
| ready | 已有成果 | 打开正文并检查每张图的状态。归档另记 archived_revision 和路径，不会把 ready 改成 archived。 |

下表路径基于 `/api/jobs/{任务 ID}`。

| 操作 | 接口 | 结果 |
| --- | --- | --- |
| 重试 / 恢复 | POST /retry | 重新入队，按已有片段、模型配置和检查点决定从哪里继续。有手工修订且有正文时，禁止整个任务重跑。 |
| 补充材料 | POST /input | 保留原件列表，清空当前片段、结构化笔记、正文和图示，修订号加一后排队。它会换用新输入，不是把两份字幕拼接。 |
| 修订 Markdown | PUT /markdown | 保存旧稿，设置 manual_edited 与 body_edited，标记待复核。禁用依赖旧主张的自动补图。 |
| 改图 / 重绘 | PUT /diagrams/{id} 或 POST /diagrams/{id}/retry | 直接在本机用新源码或旧源码渲染，不请求文本模型。若没有源码，需先补源码或重新生成图示。 |
| 补图 / 重新生成 | POST /diagrams/regenerate | 按选中的图种重新排队并请求文本模型。基于现有结构化正文，替换对应图示，保留其余正文。 |
| 手绘章节图 | POST /illustrations/previews | 独立图像服务只处理该章节的有效材料和选定参考图。人工修订的正文必须含可核对的片段链接。确认采用才写入资源、摘要和正文。 |
| 导出 / 归档 | GET /download 或 POST /archive | 下载生成可携带文件；归档在工作区建立正式条目。已归档副本不会跟随工作草稿自动变化。 |

## 文件与数据

| 位置 | 职责 |
| --- | --- |
| .edgenote/tasks.sqlite3 | 动态任务列表、当前正文、状态、修订号及后台心跳。 |
| .edgenote/jobs/{id}/inputs、media、runs/{run_id} | 上传原件、可用音轨、本轮元数据、转写与阶段成果。 |
| .edgenote/jobs/{id}/asr-cache、notes-cache-*、diagram-cache | 本地转写、模型批次与补图检查点。换模型或改关键参数会影响正文缓存匹配。 |
| .edgenote/jobs/{id}/assets、revisions | 已发布图示和旧版 Markdown。 |
| .edgenote/models、archive-journals | 共享语音识别模型与待完成的归档事务。 |
| 笔记/{条目ID}/ | 正式笔记.md、manifest.json、可编辑图源和已发布图像。 |
| 原始资料/{条目ID}/ | 原始材料、来源与提取记录、字幕或转写。 |
| 索引.md、专题/主题索引/ | 面向人工浏览的总索引与主题入口。网页知识库通过 library.py 直接扫描笔记目录。 |

## 优先改善的四处体验

- **一条长任务会占住队列**：单 Worker 串行执行，长视频的转写和多批模型调用会延迟后续任务。建议首先在提交前展示预计批数，处理中显示已完成批次和正在处理的图种，再评估是否需要并行。
- **转写可能漏掉画面的信息**：常规路径将 visuals_read 设为 false。原片里的矩阵、题板、场景和数值未必进入字幕。像《蒹葭》这样的精细演示依赖额外画面核对与专门制作。可增加用户确认的关键帧采样、文字提取与时间绑定。
- **图的风格可复用，专属实验仍需实现**：相同层级数据由本地引擎统一排版；不同模型仍可能选择不同概念和例子。建议把原始输入、状态变化、可调参数、对照值和验证算式定义成受限数据模板，逐步复用过桥、分块累积等交互。
- **完成、完整和可信是三个问题**：ready 表示任务已产出正文；图示可能缺失，转写也可能有误。建议在结果页并列显示正文覆盖、图示成功数、画面覆盖与待核对引用数。

## 进一步阅读

[实现契约](../implementation-contract.md) · [内容与图示规则](../knowledge-note-layout.md) · [启动说明](../../README-local-web.md)
