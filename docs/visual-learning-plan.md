# 可视化笔记工作流与验收清单

目标：读者能追踪一个对象，预判变化，修改条件验证，并从任意步骤返回原文。以 CS336 第一讲为基准，另用 FlashAttention、Q-Learning、Agent 评测检验不同题材。公开仓库内置 FlashAttention 和 CPU、GPU、NPU 两篇示例。其他课程场景需另备匹配的本机归档；没有课程资料时，可用下方的温控样例复现通用流程。

|阶段|交付与验收|
|---|---|
|1 · 阅读顺序|CS336 首屏保留可操作例子。实验放在讲解所在章节。目录能到达正文，打开引用、调字号、在分词实验室切换标签后保留演算状态。刷新页面或打开独立图解时不要求恢复另一视图的参数。|
|2 · 画布|全图使用正文宽度，节点关系由同一份边表绘制。静态图和动态分支分开，能够往返上游和下游，手机优先呈现可读的局部。导图分支可关联正文、实验和证据。|
|3 · 机制演算|按原文位置固定字符；展示重叠计数、非重叠替换、并列选择、规则迁移、解码和矩阵规模。允许换输入、回退、预测及纠错。保留诗句演算和过桥实验。|
|4 · 模型接入|过程图附带有版本的有限实验描述，校验引用、输入、边界和结果。只运行内置运算；旧笔记或超出能力的内容仍可看来源、原图和过程。|
|5 · 发布检查|前后端测试、构建、规则包验证；实际打开四篇笔记与导出 HTML，检查窄屏、离线、分支切换、状态保留、时间引用与数值。|

目录验收：仅看主节短名能定位知识点，子节显示具体机制和条件。检查主节与子节跳转、刷新后的章节深链、全标题与实验落点。用 `scripts/note-rules.py` 检查候选模型的短名格式和重复项，按[命名规则](workflow/model-playbook.md#阅读导航先给出知识点名称)核对语义。

验收问题：为什么 aa 数到 4 次只替换 2 次？两条路径都得到 X，遇到 ab 有何差别？旧分数为何要重缩放？过桥后读哪行、写哪格？增加两次机会让得分上升，能否推出单次能力提高？

跨模型评估在同一组输入上记录来源覆盖、误差、降级原因与读者能否迁移到新例子。模型结构检查通过和教学效果达标分开记录。

## 工作流和组件边界

```mermaid
flowchart TD
  raw[原始资料与时间片段] -->|保留位置和覆盖范围| body[逐批提取主张与贯穿实例]
  body -->|原句、ID、范围校验| check{证据完整吗}
  check -->|本批异常| repair[给出字段位置，限次修复]
  repair -->|仅重试本批| body
  check -->|单批| fixed[正文与来源检查点]
  check -->|多批| order[按主题编排，保留全部主张 ID]
  order -->|编排失败复用原章节| fixed
  fixed -->|按已选图种分别准备上下文| brief[图示输入]
  brief -->|问题和例子| map[思维导图]
  brief -->|组成与读写| graph[内部结构图]
  brief -->|一次具体运行| process[过程图与可选实验]
  process -->|节点和有向边| trace[追踪状态，预测与揭晓]
  process -->|声明的运算与参数| verify{输入有据且结果可复算吗}
  verify -->|是| lab[可改参的实验]
  verify -->|否| trace
  map -->|引用定位| reader[按章节挂载]
  graph -->|全图与邻接关系| reader
  trace -->|逐步回放| reader
  lab -->|回到主张所在节| reader
  fixed -->|单图失败也能阅读| reader
  reader -->|同一组件和输入| html[网页与离线 HTML]
  fixed -->|保留图源和相对链接| archive[Markdown 和归档]
```

| 维护位置 | 职责 | 变更后的检查 |
|---|---|---|
| `apps/server/edgenote/note_contract.py`、`notes_schema.py` | 模型指令、字段、版本与阶段缓存摘要 | 验证各阶段响应，旧响应可省略实验 |
| `notes.py`、`experiments.py`、`artifacts.py` | 代表主张、单图校验、重算、归档字段筛选 | 错误输出和未知运算只丢弃该项，人工修订避免带出旧实验 |
| `apps/web/src/experiments.ts`、`Experiment.tsx` | 浏览器复算和可操作组件 | 对照原例、零值、阈值等号及单次和多轮结果 |
| `MarkdownView.tsx`、`FigureStage.tsx`、`Visual.tsx` | 章节定位、导图、分支探索与来源 | 只展示当前分支；打开来源后回到同一状态 |
| `scripts/note-rules.py`、`apps/web/scripts/qa-reading.mjs` | 导出运行时合约、试跑结果与离线阅读检查 | 同一输入换模型，逐项比较数值、缺失和误判 |

## 本机复现

先按项目说明构建网页。在项目根目录执行以下命令，第一条使用包内温控参考响应，不需要模型服务；第二条使用 Chrome 离线打开本机生成的 HTML，可以追加更多受信任的 EdgeNote 导出路径。机器只有 Edge 时，在当前 PowerShell 会话设置 `$env:EDGENOTE_BROWSER = 'msedge'`。规则压缩包只携带合约和试例，执行命令需要项目源码。

```powershell
.venv\Scripts\python.exe -X utf8 scripts\note-rules.py --zip .edgenote\EdgeNote-rules-v23.zip --html .edgenote\EdgeNote-example-v23.html
node apps/web/scripts/qa-reading.mjs ".edgenote/EdgeNote-example-v23.html"
```

检查输出在 `output/playwright/reading-audit/`。验收脚本会核对实验能否定位、临界值是否正确、窄屏表格宽度、脚本错误、缺失图片提示以及离线请求；仍需目视查看连线和断行，并用新的真实材料人工判断例子与知识结论是否相符。 三种连续动效额外保存五个桌面关键帧与手机中点，并检查复核意见的导出与定位。逐帧评审见[动效手册](workflow/motion-playbook.md)。
