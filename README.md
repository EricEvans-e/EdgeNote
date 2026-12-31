# EdgeNote

把 B 站视频、字幕和本地音视频整理成带时间定位的 Markdown 笔记。在浏览器里阅读正文、展开思维导图、逐步查看演算，也可以导出独立 HTML 或 ZIP。

[本机使用说明](README-local-web.md) · [工作流程与架构](docs/workflow/README.md) · [模型接入手册](docs/workflow/model-playbook.md) · [HTTP 接口](docs/implementation-contract.md)

## 先看效果

首次启动后可以直接打开「精选图解」。两篇示例都附带可编辑图源和原片时间索引，无需配置模型。

| 示例 | 可以尝试的操作 |
| --- | --- |
| [FlashAttention](笔记/20261125-FlashAttention-显存与速度优化机制/笔记.md) | 用“蒹葭苍苍，白露为霜”逐字计算权重，比较整行与分块 softmax |
| [CPU、GPU 与 NPU](笔记/20261117-CPU-GPU-NPU/笔记.md) | 追踪四个线程分别走哪条分支，观察结果怎样按原顺序合并 |

![EdgeNote 知识结构图示例](笔记/20261125-FlashAttention-显存与速度优化机制/思维导图.png)

## 在 Windows 上启动

准备 Python 3.11–3.13、uv、Node.js 和 npm。处理音视频需要 FFmpeg，图示渲染使用 Edge、Chrome 或 Playwright Chromium。

```powershell
git clone https://github.com/EricEvans-e/EdgeNote.git
cd EdgeNote
uv sync --frozen
cd apps/web
npm ci
npm run build
cd ../..
.\scripts\start-local.ps1
```

打开 [127.0.0.1:8765](http://127.0.0.1:8765/)。后续启动可双击根目录的 `启动EdgeNote.cmd`。如果本机没有 Edge 或 Chrome，在 `apps/web` 执行 `npx playwright install chromium`。

## 整理一段视频

1. 在「连接与设置」填写自己的 OpenAI 兼容接口地址、模型名和 API Key。支持 Responses 和 Chat Completions。
2. 新建笔记，输入链接或 BV 号，可选择分 P 和字幕轨。也可以直接导入字幕、音频或视频。
3. 选择笔记深度和图示类型。正文分批保存，图示可独立重试。长课程可通过时间引用定位原始片段。
4. 在阅读页检查关键计算、图中关系和自测答案。下载 Markdown、HTML 或 ZIP，或归档到本机知识库。

## 阅读导航与交互实验

目录用简短的知识点名称定位章节，正文保留完整问题。写作时可以用 `## RoPE 旋转位置编码｜为什么同移不改变点积？`，再用三级标题展开旋转矩阵和多频配对。网页与离线 HTML 共用同一阅读器。

模型可提交相邻合并、独立重试、Q 值更新、阈值判断、RoPE 平移、门控预算和键值共享七类实验。服务端核对来源和计算，阅读器支持改参、对照及复位。[生成规则与示例](docs/workflow/model-playbook.md) · [离线验收](docs/visual-learning-plan.md)

## 数据与开发

FastAPI、任务进程和 React 前端在本机运行。语音识别使用本地 faster-whisper；生成笔记时，所需字幕和文本会发送给你配置的模型服务。可选教学配图使用独立配置。

任务和缓存位于 `.edgenote/`。个人原件、笔记、主题索引和环境配置默认由 Git 忽略。仓库只跟踪两篇内置示例的图解、正文和定位数据。

- [内容与图示标准](docs/knowledge-note-layout.md) · [跨模型验收](docs/model-independent-note-standard.md)
- [试跑样本与评分表](docs/workflow/model-trials.md) · [模板](模板/) · [知识整理示例](示例/知识整理方式.md)
- 后端检查：`.venv\Scripts\python.exe -m pytest -q`
- 前端检查：在 `apps/web` 执行 `npm test`、`npm run typecheck` 和 `npm run build`
