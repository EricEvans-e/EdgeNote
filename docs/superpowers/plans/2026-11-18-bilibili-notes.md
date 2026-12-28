# B 站视频转笔记：实施与验收记录

更新日期：2026-11-18。用户已确认 Windows 本机运行、浏览器操作、单人使用，并授权开始完成。设计依据保留在 [原设计方案](../specs/2026-11-18-bilibili-notes-design.md)，运行方式见 [本机工具说明](../../../README-local-web.md)，最终接口见 [实现契约](../../implementation-contract.md)。

## 1. 实施范围

已实现：B 站 BV/URL/分享文字/短链与分 P、独立字幕获取与选轨、字幕/本地媒体导入、本地 ASR、完整知识笔记、三类可选图、编辑修订、断点恢复、Markdown/ZIP、原始材料与 EdgeNote 归档。

首版边界继续有效：不安装常驻服务、目录监听或定时任务；不自动读取浏览器 Cookie；不接云 ASR、自动联网事实补充、视频画面理解、合集批量或服务器多用户部署。第一版按字幕/转写处理，界面明确说明画面未读取。

## 2. 实际文件职责

| 文件 | 职责 |
| --- | --- |
| `apps/web/src/NewTask.tsx` | 视频、分 P、字幕轨、文件、笔记深度和图类型输入 |
| `apps/web/src/App.tsx` | 任务历史分页、切换与状态刷新 |
| `apps/web/src/JobDetail.tsx` | 笔记、来源、图示、补图、编辑、导出、归档 |
| `apps/web/src/SettingsPanel.tsx` | 服务、协议、凭据与高级生成配置 |
| `apps/web/src/MarkdownView.tsx` | 安全 Markdown、图示和原材料链接 |
| `apps/web/scripts/render-diagram.mjs` | 同源 SVG/PNG 渲染 |
| `apps/web/scripts/mindmap-layout.mjs` | 长中文标签的无重叠树布局 |
| `apps/server/edgenote/app.py` | API、上传校验、本机访问边界与静态网页 |
| `apps/server/edgenote/acquisition.py` | 视频与字幕/音轨、格式解析、ASR 与重叠边界 |
| `apps/server/edgenote/notes.py` | 完整分批正文、校验、缓存、独立图示生成和 Markdown |
| `apps/server/edgenote/notes_schema.py` | 严格正文/图示输出结构 |
| `apps/server/edgenote/notes_transport.py` | 可取消的 Responses/Chat 流式与非流式传输 |
| `apps/server/edgenote/diagrams.py` | 内容节点关系→安全 Mermaid→渲染清单 |
| `apps/server/edgenote/worker.py` | 独立进程、取消、恢复、修订与阶段产物 |
| `apps/server/edgenote/store.py` | SQLite 事务、运行令牌和任务状态 |
| `apps/server/edgenote/artifacts.py` | 原材料、可移植导出、SHA256、归档事务和索引 |
| `scripts/start-local.ps1`、`启动EdgeNote.cmd` | Windows 本机启动 |

## 3. 阶段验收

### P0：技术验证与锁定

- [x] Windows Python、Node、uv、FFmpeg、Edge、中文字体、SVG/PNG 渲染验证；`uv.lock` 和 `package-lock.json` 保留实际依赖组合。
- [x] BV、URL、分享文字、短链逐跳域名、分 P 与无效输入回归测试。
- [x] 真实样本 `BV1wbcdeWENh`：匿名字幕接口返回 needs_login，元数据的空字幕列表不被当作无字幕。
- [x] 匿名音轨取得 11.6 MB；音频实际 457.173 秒，CPU tiny/small 均有实际运行记录。
- [x] 自定义 Responses 服务真实生成短笔记与全片笔记；结构化输出、流式终态、取消与截断有测试。
- [x] BiliNote 作为能力与许可证参考，未复制整套项目；已归档 bilibili-api 未作为核心依赖。

### P1：字幕到完整笔记

- [x] SRT/VTT/平台 JSON/带时间 TXT 导入，明确原视频/已知偏移/本地时间基准；坏段整份拒绝。
- [x] 正文分批展开并保存所有已校验章节，图示独立；引用 ID、时间边界和逐字引文校验。
- [x] 真实样本：212 段字幕、7 批、38 节、113 条主张、5 道自测，processed_segment_ids 覆盖全部输入。
- [x] 来源主张、解释、类比、推导、待核查分别标注；批次边界只属于对应章节，整体覆盖不被误写为局部。
- [x] Markdown/ZIP、正文编辑、来源跳转；人工正文不会被整体恢复覆盖。
- [x] 正文自由编辑与图源码编辑分开标记；正文编辑后自动补图返回明确 409，避免旧结构化 claims 回流；补充新材料会清除旧正文修订标记。

### P2：自动获取、ASR 与恢复

- [x] 元数据、分 P、独立字幕轨与登录/无字幕/限制/失效/网络分类；可访问音轨分支不影响已有字幕。
- [x] 显式会话 Cookie 和本地输入；原始材料留存，不写凭据到日志或导出。
- [x] ASR 采用 300 秒核心块加前后 2.5 秒上下文、词中点归属与确定性去重，保留原始识别审计和警示。
- [x] small 全片实际 204 段；主动取消后跳过已完成核心块，完整缓存再次读取逐字段一致。
- [x] SQLite、run_id、单 worker 锁、父进程退出检测、取消与中断恢复；旧请求不能污染新补充材料。

### P3：图示与工作台

- [x] 无图/思维导图/内部结构图/过程示例可选；正文和每图状态独立。
- [x] 节点引用当前结构化 Claim；单独补图不生成另一份正文，不产生悬空证据 ID。自由编辑正文后停用自动补图，避免结构化 Claim 与 Markdown 分叉；已有图仍可编辑源码和重渲染。
- [x] 实际三图保存 MMD/SVG/PNG；中文长标签导图按浏览器字体计算，节点相交、文字越界和标签变化检查均为 0。
- [x] 结构图展示内部单元与关系，过程图展示已有具体坐标例子的输入/中间值/输出；标注教学概念示意。
- [x] 图编辑新修订、源码重渲染、失败回滚、节点证据定位；禁止 HTML/脚本/外链执行。
- [x] 桌面与 390px 手机浏览器实测无横向溢出或 pageerror。
- [x] 增加正文/图示提示词和排版验收规则；案例按结论、对比、任务筛选、运行示例、边界、自测排序。
- [x] 思维导图、处理器选择逻辑、GPU 条件分支三图重绘并保留 MMD/SVG/PNG；决策形状、并列互斥条件和真实结果汇合有回归约束。
- [x] 正式案例正文与知识索引更新；旧只读案例快照先留档，再同步展示内容和三图资产。
- [x] Markdown 阅读器提供折叠章节导航、对比表格样式、图注/放大和可折叠 MMD 源码；网页验收检查案例三图与目录。
- [x] 正文及独立图示提示缓存版本升级，旧版生成检查点不复用新版排版规范。

### P4：导出、归档和交付

- [x] ZIP 包含全部图示、字幕与安全元数据；大音视频默认遗漏有记录，可显式包含。
- [x] 原始材料 SHA256、完整来源、frontmatter、相对路径和未核查状态保留；知识索引及主题关联更新。
- [x] 相同 bvid+cid 关联、重复归档保护、ID 冲突、新修订和 journal 恢复；不覆盖旧原文件。
- [x] 真实任务在隔离知识库归档测试：所有相对链接可访问，重复调用不覆盖，正式项目旧条目与索引未被测试修改。
- [x] 完成 Windows 启动脚本、网页设置、文档、生产构建和当前运行页的冒烟。

## 4. 验证入口与证据

- 后端：`.venv\Scripts\python.exe -m pytest -q`。
- 前端：在 `apps/web` 运行 `npm test`、`npm run typecheck`、`npm run build`。
- 图布局：`node --test apps/web/scripts/mindmap-layout.node-test.mjs`。
- 实际页面：`node apps/web/scripts/qa-local.mjs`（先启动服务）。
- 真实生成：`.edgenote/full-validation/` 与应用历史中的“CPU、GPU、NPU：全片知识笔记”。
- 真实转写：`.edgenote/validation-media/small-validation/ASR-small验证记录.md`。
- 无字幕自动链：`.edgenote/no-subtitle-validation/validation.json`，记录 URL-only → 可访问音频 → 本地 ASR → 完整笔记 → 导图 → Markdown/ZIP → 隔离归档的实际结果。
- 正文和图示排版规则：[知识笔记与图示排版规则](../../knowledge-note-layout.md)；案例文件：[CPU、GPU、NPU 笔记](../../../笔记/20261117-CPU-GPU-NPU/笔记.md)。

这些记录证明实现与已覆盖场景的行为；不承诺第三方平台永远可访问、自动转写无术语错误或来源事实已经外部核验。测试密钥不会写入文档，运行凭据保存在会话或 Windows 凭据管理器。
