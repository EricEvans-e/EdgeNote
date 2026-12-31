# EdgeNote 工作流与系统结构

接入新模型时请先读[跨模型执行手册](model-playbook.md)，再用[六组试跑材料](model-trials.md)核对证据、流程和交付结果。

模型协议 2.3。八个职责模块共用浏览器工作台、本机 API 和单个后台任务进程。

[打开独立交互说明](index.html) · [流程图源文件](flow.mmd) · [结构图源文件](architecture.mmd)

## 任务流程

![任务流程](flow.svg)

## 系统结构

![系统结构](architecture.svg)

## 八个职责模块

### 01 浏览器工作台：选择材料、追踪进度、阅读与编辑

新建页接受链接、BV 号、分享文字或文件。可先识别标题、分 P 与字幕轨，再提交；预识别不是创建任务的前提。网页默认标准深度、三种图全选、本地转写关闭。

存在活跃任务时，前端首次约 1.8 秒后刷新，之后每轮完成再等约 2.2 秒。浏览器轮询任务和健康状态，模型流式响应由后端消费。关闭页面并不会取消任务，前提是服务仍在运行。

源码：[NewTask.tsx](../../apps/web/src/NewTask.tsx) · [App.tsx](../../apps/web/src/App.tsx) · [JobDetail.tsx](../../apps/web/src/JobDetail.tsx) · [Library.tsx](../../apps/web/src/Library.tsx) · [api.ts](../../apps/web/src/api.ts)

### 02 本机 API 与设置：接收请求，区分同步操作和排队作业

FastAPI 默认监听 127.0.0.1:8765，同时提供生产网页和 /api。POST /api/resolve 是可选预览；POST /api/jobs 校验选项、登记任务、保存上传材料并排队。字幕上限 8 MB，单个上传文件上限 500 MB。

非敏感设置写入 .edgenote/settings.json。文本密钥可放系统凭据存储，B 站 Cookie 仅留在服务内存。图像服务使用独立配置。Worker 领取任务时复制当前设置，改配置不会让在跑的任务中途换模型。

源码：[app.py](../../apps/server/edgenote/app.py) · [settings.py](../../apps/server/edgenote/settings.py)

### 03 任务调度与持久化：SQLite 作队列，单个 Worker 领取任务

同一工作区通过 worker.lock 限制后台消费者。SQLite 使用 WAL；jobs 表保存状态与任务 JSON，meta 记录心跳。Worker 空闲时约每 0.5 秒查一次队列，按创建顺序取一条任务。

领取时事务内写入 running 和新的 run_id。进度与结果写回要同时匹配任务状态和 run_id，避免过期执行覆盖新结果。服务重启会把遗留 running 标为 interrupted，等待用户恢复。

源码：[store.py](../../apps/server/edgenote/store.py) · [worker.py](../../apps/server/edgenote/worker.py)

### 04 来源采集与时间轴：把不同来源统一成带时间的片段

链接任务先取元数据与字幕。只有未指定字幕轨、错误是 no_subtitle 或 needs_login，且用户允许 ASR 时才尝试拉取可访问音轨。上传的字幕优先解析，上传媒体在本机转写。已有 segments 的恢复任务跳过重复提取。

FFmpeg 处理音频，faster-whisper 以 5 分钟为核心分段，边界各带最多 2.5 秒上下文。映射分原片、本地、起点偏移三种；仅已映射的片段可精确回跳。写入 transcript.json、片段列表及覆盖信息。常规任务标记 visuals_read=false。

源码：[worker.py](../../apps/server/edgenote/worker.py) · [acquisition.py](../../apps/server/edgenote/acquisition.py)

### 05 正文生成与证据校验：按批写正文，用原始片段核对主张

每批生成和跨批编排都用[知识点命名规则](model-playbook.md#阅读导航先给出知识点名称)。标题先写概念名、比较双方或具体机制，问题可放在全角竖线后。编排时只读左侧短名检查各节能否区分，阅读页用同一份标题建立分级目录。

文本模型接收精选元数据及片段 ID、起止时间、文字。分批受字符预算、上下文和片段数共同限制。每批生成章节、主张、证据、边界、标签和自测。来源主张需有逐字引文，程序校验片段归属和文本匹配，按原片段回填时间，并标记需复核的偏差。

多批先无损合并，再尝试按 claim_id 编排主题；同一主张必须恰好出现一次。编排失败保留已合并正文，单批跳过编排。body_ready 先写可读 Markdown。引用匹配只说明文字可追溯，不能证明结论正确。

源码：[notes.py](../../apps/server/edgenote/notes.py) · [note_contract.py](../../apps/server/edgenote/note_contract.py) · [notes_schema.py](../../apps/server/edgenote/notes_schema.py) · [notes_support.py](../../apps/server/edgenote/notes_support.py) · [notes_transport.py](../../apps/server/edgenote/notes_transport.py)

### 06 图示规划与渲染：模型选择内容，本机程序决定图形

按选中的图种逐张请求。导图覆盖主题，结构图解释部件与接口，过程图追踪同一实例。节点用 claim_refs 连接正文。过程图还可提交最多三项 experiments，服务端逐项核对输入、来源和计算结果；无效实验单独舍弃，图示与正文仍然可用。

本地 Node 与浏览器生成 SVG，并尝试生成 PNG。思维导图使用专门的双栏树布局，关系图使用 Mermaid。单张失败可保留正文。已有源码可直接重新渲染；要改变内容与关系才需要重新调用文本模型。

源码：[notes.py](../../apps/server/edgenote/notes.py) · [experiments.py](../../apps/server/edgenote/experiments.py) · [diagrams.py](../../apps/server/edgenote/diagrams.py) · [图示渲染](../../apps/web/scripts/render-diagram.mjs) · [导图排版](../../apps/web/scripts/mindmap-layout.mjs)

### 07 交互阅读与人工修订：核对来源、修改正文、演示与配图

正文在关联章节展示实验，导图按引用跳转。全图和节点探索分开显示，窄屏把表格按行重排。通用步骤可预测、揭晓、回看。分镜与复核按图名、动作或配图查找，可标记问题并导出意见。相邻合并、独立重试、Q 值更新、阈值判断、RoPE 平移、门控预算与键值共享可改参重算。诗句、过桥、矩阵等专门场景仍由匹配的组件提供。

正文手改会保存旧版本、增加修订号并设置 body_edited，禁止根据旧主张自动补图。仅改图源码仍可重绘。章节配图由用户主动发起；可附所选参考图，先生成预览，确认后才加入笔记。未采用的预览原图保留。

源码：[Reader.tsx](../../apps/web/src/Reader.tsx) · [MarkdownView.tsx](../../apps/web/src/MarkdownView.tsx) · [Atlas.tsx](../../apps/web/src/Atlas.tsx) · [FigureStage.tsx](../../apps/web/src/FigureStage.tsx) · [Visual.tsx](../../apps/web/src/Visual.tsx) · [Walkthrough.tsx](../../apps/web/src/Walkthrough.tsx) · [Experiment.tsx](../../apps/web/src/Experiment.tsx) · [experiments.ts](../../apps/web/src/experiments.ts) · [IllustrationPanel.tsx](../../apps/web/src/IllustrationPanel.tsx) · [MotionLab.tsx](../../apps/web/src/MotionLab.tsx) · [SceneDesk.tsx](../../apps/web/src/SceneDesk.tsx)

### 08 导出、归档与知识库：把工作中的任务转为可携带或长期保存的成果

有 Markdown 即可请求下载。MD 只含正文与相对链接；HTML 内嵌阅读器、可用图片、片段和演示数据；ZIP 含正文、图示、清单和来源，默认省略原音视频。只读知识库入口提供 MD 和 HTML。

归档校验材料和摘要，写入笔记、原始资料和索引。网页按目录扫描笔记.md，manifest.json 补充来源和演算。首页和任务搜索合并展示两类入口，归档不参与任务计数与轮询。单独复制 HTML 到笔记目录不会创建条目。

源码：[app.py](../../apps/server/edgenote/app.py) · [reader.py](../../apps/server/edgenote/reader.py) · [artifacts.py](../../apps/server/edgenote/artifacts.py) · [library.py](../../apps/server/edgenote/library.py)

## 模型实际处理哪些材料

在「连接与设置」查看本机文本模型、接口、流式模式和转写模型。每次执行以任务领取时的配置为准，复核生成历史时查看该次处理记录。过程图的实验建议随该图一起返回，本机复算和读者改参都不增加模型请求。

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

## 运行边界与排查

- **任务排队**：单个 Worker 按顺序处理。检查 `/api/health` 的 `worker_alive` 与 `heartbeat`，再确认队首任务的阶段和进度。
- **画面与字幕**：常规流程读取字幕或转写，画面里的公式、矩阵和动作需要单独核对。仅有字幕时不能据此断言已经复现原片画面。
- **实验缺失**：先检查是否选择了过程图、主张和片段是否齐全，再检查运算、参数和期望值。正文或过程图手改后停用旧实验。超出内置运算的内容可以按已有步骤回看。
- **交付检查**：ready 表示已有正文。逐图检查预览、出处和实验；导出后断网验证，新构建不会改写先前下载的 HTML。

## 进一步阅读

[动效与分镜](motion-playbook.md) · [可视化流程与验收](../visual-learning-plan.md) · [实现契约](../implementation-contract.md) · [内容与图示规则](../knowledge-note-layout.md) · [启动说明](../../README-local-web.md)
