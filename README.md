<p align="center">
  <img src="docs/assets/edgenote.svg" width="60" height="60" alt="">
</p>

<h1 align="center">EdgeNote</h1>

<p align="center"><strong>把 B 站课程、字幕和本地音视频整理成能回看出处、能动手演算的图解笔记。</strong><br>在本机浏览器里阅读，导出 Markdown 或交互式 HTML。</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#生成第一篇笔记">生成笔记</a> ·
  <a href="#导出与归档">导出与归档</a> ·
  <a href="docs/workflow/README.md">工作原理</a> ·
  <a href="LICENSE">MIT</a>
</p>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/flashattention.png">
  <img src="docs/assets/flashattention.gif" width="100%" alt="FlashAttention 实验：选中「露」查看权重，调整后四字的分数，比较整行和分块计算的结果">
</picture>

<p align="center">
  <em>“蒹葭苍苍，白露为霜” · FlashAttention 交互笔记实录</em>
  <br>
  <a href="笔记/20261125-FlashAttention-显存与速度优化机制/笔记.md">阅读示例</a> ·
  <a href="docs/assets/flashattention.png">查看静态大图</a>
</p>

## 一篇笔记里能学到什么

**八个字分两次读，注意力的计算结果会变吗？**

打开内置的 FlashAttention 示例，固定第一个字「蒹」作为查询。选中「露」，可以看到它在整行的权重约为 **82.9%**。把八个字拆成两块，前块最高分是 12，后块是 18。合并时，前块的指数和与加权和都要先乘上 `exp(12 − 18)`。

在「统一尺度」里拖动滑杆，观察两块的权重怎样变化。恢复原例，点「核对结果」：整行计算和分块计算都得到 **10.0826**，跳过换算则得到 **6.3876**。点「原讲解」还能回到对应的字幕片段。

| 阅读时想做的事 | 在 EdgeNote 里怎么做 |
| --- | --- |
| 快速找到一个概念 | 按知识点浏览分级目录，展开思维导图查看关联主题 |
| 看清机制内部发生了什么 | 从结构图选中部件，沿输入、条件和输出逐步追踪同一个例子 |
| 检验自己的理解 | 在关键步骤先预测，再揭晓结果；有配套实验时可以改参重算 |
| 核对笔记与原话 | 点正文时间标签查看前后文；时间轴已对齐时可跳回原视频 |

<details>
<summary><strong>另一个例子：CPU、GPU 与 NPU 如何分工？</strong></summary>

四个线程分别读入 `3、12、5、20`。大于 10 的加 5，其余加 3。哪些线程会走同一条路径？两条路径执行完，输出怎么放回原来的位置？

[阅读完整笔记](笔记/20261117-CPU-GPU-NPU/笔记.md) · [查看分支图](笔记/20261117-CPU-GPU-NPU/GPU分支分歧.png) · [编辑 Mermaid 图源](笔记/20261117-CPU-GPU-NPU/GPU分支分歧.mmd)

![CPU、GPU 与 NPU 的分工、任务结构和协作方式](笔记/20261117-CPU-GPU-NPU/思维导图.png)

</details>

## 快速开始

**体验示例无需 API Key。** 在 Windows 上准备 Git、Python 3.11–3.13、[uv](https://docs.astral.sh/uv/getting-started/installation/) 和 [Node.js](https://nodejs.org/)（含 npm），然后在 PowerShell 执行：

```powershell
git clone https://github.com/EricEvans-e/EdgeNote.git
cd EdgeNote
uv sync --frozen
cd apps/web
npm ci
npm run build
cd ../..
.\启动EdgeNote.cmd
```

打开 [127.0.0.1:8765](http://127.0.0.1:8765/)，在首页「精选图解」选择一篇笔记。下次双击根目录的 `启动EdgeNote.cmd` 即可。

- **处理音视频**：安装 [FFmpeg](https://ffmpeg.org/download.html) 并加入 PATH。已有字幕时可以直接导入。
- **渲染图示**：使用本机 Edge 或 Chrome。没有这两个浏览器时，在 `apps/web` 中运行 `npx playwright install chromium`。
- **端口被占用**：在项目根目录运行 `.\scripts\start-local.ps1 -Port 8767`，然后打开 [127.0.0.1:8767](http://127.0.0.1:8767/)。

## 生成第一篇笔记

1. **连接模型。** 打开「连接与设置」，填入 OpenAI 兼容服务的地址、模型名和 API Key，选择服务支持的 Responses 或 Chat Completions 协议。
2. **选择材料。** 在「新建笔记」粘贴链接、BV 号或分享文字，点「识别」选择分 P 和字幕轨。也可以导入 SRT、VTT、平台字幕 JSON、带时间戳的 TXT 或本地音视频。
3. **选择深度和图示。** 初次使用可选「标准」和「全部图解」。也能单选思维导图、结构图或分步演示。点「开始整理」后，长课程会分批生成正文，再逐张生成图示。
4. **阅读与复核。** 从目录进入章节，核对时间引用、数值和自测答案。单张图失败时可以单独重试；任务中断后可从已保存的批次恢复。

> **没有可用字幕？** 如果能取得音轨，可开启「允许本地语音转写」，由 faster-whisper 在本机转写。首次使用需要下载语音模型。也可以补充自己的字幕文件。常规生成以字幕或转写为依据，画面中的公式、板书和动画需要另行核对。

## 导出与归档

| 选择 | 适合用来 | 保存的内容 |
| --- | --- | --- |
| Markdown | 在编辑器里继续整理 | 正文、时间引用和相对资源链接 |
| 离线 HTML | 在另一台电脑上复习 | 单文件内嵌阅读器、已引用图片、片段和可用实验，双击即可打开 |
| ZIP | 一起带走正文与资源 | Markdown、图源、预览、字幕和清单，默认省略原始音视频 |
| 本机归档 | 长期检索和关联 | 写入 `笔记/` 与 `原始资料/`，更新索引，可按标题、正文或作者查找 |

**数据去向。** 工作台、任务队列和语音转写在本机运行。生成笔记时，相关字幕、文本和来源信息会发给你配置的模型服务。可选的手绘配图使用独立服务。任务、草稿和缓存保存在 `.edgenote/`；仓库默认忽略个人材料和运行数据。

## 开发与扩展

前端使用 React 和 TypeScript，FastAPI 同时提供网页与 API，独立的 Python 任务进程负责采集、转写、生成和渲染。

实验由模型提供有出处的输入，服务端检查引用和结果，浏览器根据参数重新计算。目前支持 **相邻合并、独立重试、Q 值更新、阈值判断、RoPE 平移、门控预算、键值共享**。可用实验取决于材料和输入是否完整；上面的诗句演算是为 FlashAttention 设计的专属示例。

| 想了解 | 文档 |
| --- | --- |
| 安装、模型配置和常见问题 | [本机使用说明](README-local-web.md) |
| 一段视频怎样变成笔记 | [工作流与架构图](docs/workflow/README.md) · [HTTP 接口](docs/implementation-contract.md) |
| 接入另一个模型 | [跨模型执行手册](docs/workflow/model-playbook.md) · [六组试跑材料](docs/workflow/model-trials.md) · [验收标准](docs/model-independent-note-standard.md) |
| 设计图解与演算 | [正文与图示规范](docs/knowledge-note-layout.md) · [动效手册](docs/workflow/motion-playbook.md) · [笔记模板](模板/) |

<details>
<summary><strong>运行测试，生成一份不调用模型的离线样例</strong></summary>

完成首次构建后，在仓库根目录执行：

```powershell
.\.venv\Scripts\python.exe -m pytest -q
npm --prefix apps/web test
npm --prefix apps/web run typecheck
.\.venv\Scripts\python.exe -X utf8 scripts/note-rules.py --html .edgenote/temperature.html
```

打开 `.edgenote/temperature.html`，把读数分别调到 69、70、71，观察读数恰好等于阈值时会走哪条分支。这个例子使用仓库内的参考响应。要打包生成规则或检查窄屏与断网阅读，见[可视化验收流程](docs/visual-learning-plan.md)。

</details>

## 许可证

EdgeNote 的原创软件和配套文档采用 [MIT 许可证](LICENSE)。你可以使用、修改、分发和商用；分发软件副本或其实质性部分时，请保留版权声明和许可声明。

第三方依赖、课程视频、字幕、截图及其他第三方素材遵循各自的许可或授权条件。本项目的 MIT 许可不授予这些材料的使用权。

Copyright (c) 2026 EricEvans-e
