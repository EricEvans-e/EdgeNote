# 正文与逻辑图排版实施记录

日期：2026-11-18。用户确认保留来源结论，重组已有材料支持的解释与例子，并要求为正文、示意图和流程图制定提示词和规则。

目标：将案例改为可扫读、可追溯的知识笔记；图形区分层级、结构、数据分发与条件分支。

技术：现有 React Markdown 阅读器、FastAPI、受限 Mermaid、同源 SVG/PNG 渲染器。当前目录没有 Git，不创建仓库。

- [x] 在 notes_support.py 补充正文阅读顺序、知识属性和图示语义提示；在 docs/knowledge-note-layout.md 固化规则。
- [x] 先复现互斥步骤被顺序连接的问题，再修改 diagrams.py：保留真实 edges，步骤仅解释组件动作和数据；支持决策与起止形状。
- [x] 增加分组内形状、并行数据分发、含义明确的边标签回归；使用 pytest 验证。
- [x] 重组 CPU/GPU/NPU 案例，保留已有来源与核查边界；提供知识总览、选型逻辑和分支实例三种视图。
- [x] 阅读器提供标题导航、可放大图示和源码折叠展示；预览隐藏 frontmatter，下载保留原始 Markdown。
- [x] 同一 MMD 渲染 SVG/PNG，实际预览检查，7个入口文件本地链接均有效。
- [x] 现有案例加载三张图；更新只读缓存并保留原笔记和图示快照。
- [x] 后端191项、26个子测试，前端42项、构建、5项导图布局通过；生产页面桌面/手机无运行异常。

独立审查发现多批正文仍按批次加标题；现已改为按类型与同标题合并主题、保留所有主张与证据。局部导读仍留在主题章节；近义标题不做自动语义合并。正文缓存升至7、图示缓存升至2。GPU分支图描述每线程逻辑选路，不声称两条warp路径硬件同时执行。

校验入口：项目根 `.venv\Scripts\python.exe -m pytest -q`；apps/web 内 `node node_modules/vitest/vitest.mjs run --maxWorkers=1 --minWorkers=1`、`npm run build`；图布局 `node --test apps/web/scripts/mindmap-layout.node-test.mjs`。
