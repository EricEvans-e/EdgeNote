# EdgeNote 模块与 HTTP 契约

描述已实现接口；运行方式见 [本机工具说明](../README-local-web.md)，正文和关系图提示约束见 [排版规则](knowledge-note-layout.md)，跨模型质量和模型接入标准见[制作与接入标准](model-independent-note-standard.md)。

## 运行和数据边界

模型协议 2.3 的阶段为 `body / editorial / mindmap / structure / process`。阶段指令、系统提示和 Schema 的摘要由 `note_contract.revision` 计算，保存在 `note.processing.rules` 中。正文和编排规则影响正文缓存，各图规则独立影响图示缓存。严格输出、JSON 模式和纯提示模式共用本地结构及证据校验。现有笔记及历史图源仍可读取。样例、字段和复核方法见[跨模型执行手册](workflow/model-playbook.md)。

过程图的 `diagram_specs[].experiments` 使用[内置实验协议](model-independent-note-standard.md#53-可复算实验协议-v1)。归档与离线导出时从可用图中提取核验通过的实验，写入 `reading_note.diagram_specs`。实验按 `claim_id → sections[].heading` 插入正文，按 `segment_ids` 回看来源。预测和播放器状态在当前阅读会话内有效。主动保存的复核标记按笔记 ID 和修订存入浏览器本地，导出 JSON 中可含分镜位置、动效参数、片段 ID、起止时间及意见。它们不修改任务、归档、Markdown 或原始证据。

生产网页与 API 同源托管于 `127.0.0.1:8765`；开发 Vite 为 `127.0.0.1:5173`，代理 `/api`。FastAPI 主进程持有设置，独立 worker 领取 SQLite 队列；文件锁限制每个工作区一个 worker。

`.edgenote/tasks.sqlite3` 的 jobs 表保存任务，meta 表保存心跳。worker 更新须同时匹配运行状态与 run_id，取消后的旧结果不能污染新输入。任务文件保存在 `.edgenote/jobs/<id>/` 的 inputs、runs、asr-cache、notes-cache-*、diagram-cache、assets、revisions；ASR 共享权重位于 `.edgenote/models/`。

所有时间为毫秒。平台原生字幕和已确认映射为 timeline_id=original，start_ms/end_ms 已含偏移；source_offset_ms 仅审计，前端不得再次相加。未映射导入为 timeline_id=local，禁止精准原视频跳转。

| 数据 | 主要字段 |
| --- | --- |
| Source | bvid/aid/cid/page/pages、title、author、duration_seconds、source_published_at、url、coverage |
| Segment | segment_id、start_ms/end_ms、text、source_kind、timeline_id、mapped_to_original；可有 alignment_warning、recognizer_runs 和 boundary_method |
| Claim | claim_id、text、kind、segment_ids、evidence；kind 为 source_claim/explanation/analogy/inference/unresolved |
| Evidence | segment_id、start_ms/end_ms、quote；ID存在且引文逐字匹配；合法但偏差的时间归一到来源完整边界并标待复核；不代表事实或蕴含已外部核实 |
| Section | heading、kind、claims；语义含 mechanism/example/application 等，标题依内容命名 |
| Note | title、summary、sections、questions、limitations、tags、diagram_specs、coverage、processing |
| DiagramSpec | kind、title、nodes、edges；节点有 kind/claim_refs，必须引用当前正文；结构图含内部 groups，过程图含 groups、example、steps 与实验数组 experiments（严格输出传空数组表示无实验） |
| Diagram | id、kind、title、source、filename、svg_filename、png_filename、status/error；实际渲染成功才为 ready |
| Illustration | id、filename、section_heading、segment_ids、model、sha256、created_at、accepted_at；已确认图片的安全元数据 |
| IllustrationPreview | 随机 id、status、section_heading、annotations、model、source_revision、临时文件名；仅任务状态保存，不含 API 凭据或绝对路径 |
| OriginalAsset | 相对任务目录 path、kind、original_filename、可选 markdown_path；按清单索引下载。AI 配图使用 `generated_illustration` |

任务状态：queued/running/waiting_input/failed/cancelled/interrupted/ready；阶段：queued/resolving/extracting/transcribing/organizing/rendering/ready。任务完成、图完成与事实核查互相独立。

## 模块函数

### acquisition.py

- resolve_video(text,page=None,cookie="") → Source。BV/URL/单个分享链接；短链逐跳域名检查，显式 P 才覆盖 URL。
- list_subtitle_tracks(source,cookie="") → 安全字幕轨清单；fetch_subtitles(source,cookie="",asset_dir=None,track_id=None) → (segments,coverage)。独立播放器探针；原字幕可保存，临时授权 URL 与 Cookie 不落盘；人工选轨不静默更换。
- parse_subtitles(content,filename) → segments。支持 SRT/VTT、平台 JSON、`[MM:SS–MM:SS] 文本` TXT；整份损坏拒绝。
- acquire_audio(source,target_dir,cookie="",cancelled=...) → Path。yt-dlp，认证只在内存；字幕和媒体失败独立处理。
- transcribe_audio(path,cache_dir,model_size="small",cancelled=...,progress=...,model_dir=None) → segments。CPU int8、VAD、词级对齐、300秒核心块与上下文、可恢复审计检查点。
- AcquisitionError.code/message 为脱敏自有错误，如 needs_login/no_subtitle/restricted/unavailable/network_error/invalid_media/asr_error/cancelled。

### notes.py / notes_transport.py / diagrams.py

- generate_note(source,segments,options,settings,cancelled=...,checkpoint_dir=None,progress=...) → Note。
- 连续字幕按长度和段数分批展开，保留所有校验后的章节；processing.processed_segment_ids/all_segments_processed 记录范围。body_ready 回调可先显示完整正文，图逐张独立生成。
- 多批正文先按章节类型与标题合并，再编排主题，保留全部主张、引文和局部边界；单节超过 150 条主张时分成续节。单批摘要优先从结论型主张生成。推理强度参与正文与独立图示缓存识别，缓存版本以 `notes.py` 中 `generate_note` 和 `regenerate_diagrams` 的 `identity` 为准，与模型协议版本分开。
- regenerate_diagrams(note,kinds,settings,...) 仅以当前结构化正文生成图，不另造一份正文。失败图独立返回失败结构，不删除正文。API 会拒绝正文自由编辑后的自动补图（`body_edited=true`；旧任务只有 `manual_edited=true` 时也按正文可能已变更处理），避免把过期 claims 重新画回；现有图源码仍可单独编辑或重渲染。补充新字幕/媒体会清除旧正文修订标记并开始新的处理修订。
- Responses/Chat 支持流式与非流式，要求完整终态；截断不能算完成。请求可取消，认证请求拒绝重定向；严格结构化输出可配置一次格式协商回退，不更换服务/模型/凭据。
- render_markdown(source,segments,note,diagrams=None) → Markdown；build_diagrams(note,kinds,out_dir) → 图清单；render_diagram(source,out_path) → 同源 MMD/SVG/PNG。mindmap 使用确定性无重叠树布局，流程图使用受控 Mermaid。
- 阅读器用正文时间链接打开片段及其上下文，原文引文和复核记录保留在 Markdown 与 ZIP 中。正文目录按标题定位，阅读器只在有对应依据时提供章节、实验或来源入口。
- 自由编辑创建修订并标为人工修改、证据待复核；正文编辑另设 `body_edited=true`，仅图源码编辑保持 `body_edited=false`。引用匹配不代表事实准确；自动转写主张另标待复核。
- 手工插画使用 `body_edited` 分流：自动整理正文仅从当前选中 `Note.sections[].claims` 中 `source_claim`、`explanation`、`inference` 取 prompt 主张，跳过 `analogy`、`unresolved` 和无来源正文；相同 claim 的重复片段合并成一条注释并并列展示证据。手工正文只使用 Markdown 选中二级章节中显式 `[#sNNNN · 时间](#sNNNN)` 引用的当前段落文本；每个 ID 必须匹配本任务现有 `Segment`，注释时间按该段存储边界重算。手工插画不会清除 `body_edited`/`manual_edited` 或旧 claim 自动 Mermaid 图示保护。

## 知识库和交互阅读

- GET `/api/library?q=关键词` 扫描本机的已归档笔记，可搜索正文、标题、作者和元数据。返回不含绝对路径的只读条目标识。GET `/api/jobs/{identifier}` 通过 library- 前缀读取对应归档，无需创建数据库任务。归档资源按文件清单或对应来源目录下已引用的材料解析。
- GET `/api/jobs/{identifier}/download?format=html` 用生产构建的 dist/reader 打包单文件笔记。归档条目支持 md 和 html。任务支持 md、html 和 zip。正文资料经 React Markdown 展示，源文本不作为 HTML 或脚本执行。
- 新归档的 manifest.json 中 reading_note 保留演示需要的结构和可追溯主张。正文已自由修改时不再使用原主张。旧归档没有此字段时仍可阅读和导出。演示不依赖本地视频，示例推导单独标明，来源链接仅在时间轴已映射时启用。

## HTTP API

错误为 `{detail:"中文说明"}`，格式错误只返回脱敏字段位置，不回显输入密钥。写操作检查 Origin；Host 限本机。

| 方法与路径 | 输入 / 输出 |
| --- | --- |
| GET `/api/health` | status/version/worker_alive/heartbeat |
| GET `/api/library?q=关键词` | 按标题、作者或正文查只读归档，返回 id、title、author、date、excerpt。查询最长 200 字符 |
| GET `/api/jobs?limit=50&offset=0` | 仅分页返回数据库任务，默认 limit=200，范围 1–500。详情另取 |
| GET `/api/jobs/{id}` | 完整 Job |
| POST `/api/resolve` | JSON input、可选 page → Source |
| POST `/api/jobs` | multipart input/title/可选page/depth/diagrams(JSON数组)/allow_asr/timeline/offset_seconds/可选subtitle_track_id/可选file → Job |
| POST `/api/jobs/{id}/retry` | 恢复失败/中断阶段；人工正文禁止整体重跑 |
| POST `/api/jobs/{id}/cancel` | 取消，保留材料与检查点 |
| POST `/api/jobs/{id}/input` | multipart file/timeline/offset_seconds，保留旧输入并开始新修订 |
| PUT `/api/jobs/{id}/markdown` | JSON markdown → 人工修订 Job，并设置 `body_edited=true` |
| PUT `/api/jobs/{id}/diagrams/{diagram_id}` | JSON source → 新图修订与预览 |
| POST `/api/jobs/{id}/diagrams/{diagram_id}/retry` | 只重新渲染现有源码 |
| POST `/api/jobs/{id}/diagrams/regenerate` | JSON kinds 数组 → queued Job，仅补所选图，保留正文；正文自由编辑后返回 409 |
| GET `/api/imagegen/status` | 图片专用配置是否完整及模型名；不回传 API key |
| POST `/api/jobs/{id}/illustrations/previews` | multipart section_heading/direction/可选 reference_image → 预览 ID、图片同源 URL 和来源注释；只由用户点击触发，不修改正文 |
| GET `/api/jobs/{id}/illustrations/previews/{preview_id}` | 对应待确认的本机 PNG 预览；校验 ID、PNG 签名与预览目录边界 |
| POST `/api/jobs/{id}/illustrations/previews/{preview_id}/accept` | 核验章节仍对应当前 revision 后，把配图加入选中章节、原始材料清单和新修订 |
| POST `/api/jobs/{id}/illustrations/previews/{preview_id}/reject` | 标记预览为不采用；不修改笔记，不删除 ImageGen 临时图片 |
| GET `/api/jobs/{id}/assets/{filename}` | 清单内 MMD/SVG/PNG |
| GET `/api/jobs/{id}/originals/{index}` | 清单内原始文件 |
| GET `/api/jobs/{id}/download?format=md` | Markdown，含正文、相对资源链接及已有的来源记录 |
| GET `/api/jobs/{id}/download?format=html` | 内嵌阅读器、图、片段与合格实验的单文件；缺少阅读器构建返回 503 |
| GET `/api/jobs/{id}/download?format=zip&include_originals=false` | 正文/图/字幕/安全元数据；默认大音视频未包含会列明，可显式全量包含 |
| POST `/api/jobs/{id}/archive` | entry_id/path/duplicate/related_entries；保留原材料、更新索引、不覆盖旧条目 |
| GET、PUT `/api/settings` | 公开设置；空/缺失 api_key 保留，clear_key/clear_cookie 显式清除 |
| POST `/api/settings/test` | 用已保存配置真实请求，返回 ok/message |
| POST `/api/demo` | 已有 CPU/GPU/NPU 条目与来源的只读副本，非本次生成 |

depth：quick/standard/deep。图：mindmap/structure/process，可空。上传≤500MB，字幕≤8MB。

公开设置：base_url、model、api_mode、asr_model、persist_key、stream、reasoning_effort(default/low/medium/high/xhigh)、timeout_seconds(5—300)、context_window_tokens(4096—1000000)、max_output_tokens_limit(1000—65536)、structured_output、structured_output_fallback(json_object/prompt/none)。推理强度按 Responses `reasoning.effort` 或 Chat Completions `reasoning_effort` 发送，并进入任务缓存身份。

文本密钥只用于进程会话或系统凭据存储，Cookie 只存在服务内存。`EDGENOTE_WORKSPACE` 指定工作区。`EDGENOTE_BASE_URL`、`EDGENOTE_MODEL` 提供初值，已保存的本机设置可覆盖它们；`EDGENOTE_API_KEY` 优先于已保存的凭据。`EDGENOTE_BROWSER_PATH` 是图示渲染用的浏览器可执行文件路径。`EDGENOTE_BROWSER` 是工作台与离线验收脚本的 Playwright 通道名，例如 `chrome` 或 `msedge`。

### ImageGen 手绘教学配图

- 只从 `C:\Users\<user>\.codex\imagegen\settings.json` 读取 `base_url`、`apikey`、`model`、`preview_directory`、`final_directory`。图片凭据与文本模型配置相互独立，API key 仅在生成请求期间保留于服务端内存。
- 生成由笔记页手动发起，不进入 B 站下载、字幕提取、ASR 或自动正文生成过程。提示内容由当前选中章节的已校验 claims 构造；不发送整段视频/音频。仅用户选择的参考帧会附加至图片 API。
- 图片模型负责无文字的手绘底图；章节注释与来源时间使用现有 claim、segment_id 和 start/end_ms，不把模型生成的文字当作事实。实际图片仅生成到配置的预览目录。
- 预览必须点击“加入笔记”才会转入配置的图片最终目录、任务资产与笔记新修订。不采用的图标记为 rejected，保留在预览目录供用户自行整理；确认其中一图会让同 revision 下的其他待确认预览失效，不自动删除其临时 PNG。
- PNG 资产包含 SHA-256、章节、来源 segment_id 和图片模型元数据，加入 Markdown 后可从同源页面读取，并由现有 ZIP/归档复制流程保留。ZIP 与安全 manifest 不包含 API key、绝对本机路径或图片 HTTP 请求头。
- 参考图最大 15 MiB，提示最多 6,000 字符，图片服务响应最多 41 MiB，解码 PNG 最大 30 MiB，服务请求最长 180 秒。缺配置、参考图格式无效、来源章节变化或图片 API 失败时，正文与 Mermaid 图保持原样。
