# 28.把第三方 Skill 用进测试项目

- 来源: https://kxfgae3nvd.feishu.cn/wiki/RwAXwrrcai3Pxek20hBc3RZ5nqb
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:19:00.126Z
- 节点类型: obj_type=22

28.把第三方 Skill 用进测试项目​
8月18日修改
​
💡
手写和 Skill Creator 之外，还有更省事的一条路：直接用开源社区已经做好的 Skills。这篇讲清生态、四个获取平台，以及 Skill Installer 与复制安装，怎么安全进测试仓库～​
​
​
第三方 Skill 四个平台与安装路径​
​
▲ 图注：测试项目获取第三方 Skill 的四个平台与两种安装路径​
一、🚦 三种来源里，第三方适合补什么​
刚开始接触 Agent Skill，非常建议先用现成项目体验一下——理解 Skill 能做什么、触发方式如何工作，再决定手写或定制。​
​
​
方式​
​
​
特点​
​
​
手写 Skill​
​
	
​
完全可控，适合团队成文规范​
​

​
Skill Creator​
​
	
​
AI 搭结构，适合复杂或尚在打磨的 Skill​
​

​
第三方开源 Skill​
​
	
​
开箱即用，适合入门体验与快速补能力​
​
​
​
​
✅ 测试项目优先导入​
•
📄 docx / xlsx 文档处理​
•
🌐 Playwright / 浏览器自动化​
•
📬 Postman / API 相关​
​
​
✍️ 仍建议团队自建​
•
📋 用例库字段与优先级​
•
🐛 缺陷分级与复现模板​
•
🚚 提测门禁与日报口径​
​
​
​
❗
小贴士：开源 Skill 适合「工具能力」；用例库口径、缺陷单格式、提测检查清单仍应沉淀成项目级自有 Skill，避免每个测试同学各写一套。​
​
​
​
二、🌐 Skill 生态：为什么能跨工具复用​
Skill 由 Anthropic 率先在 Claude Code 中推出；随后 Cursor、Trae、Codex 等平台陆续支持，逐步成为 Agent 扩展能力的行业通用做法。​
​
​
要点​
​
​
说明​
​
​
发起方​
​
	
​
Anthropic（Claude Code 生态）​
​

​
​
	
​
​

​
​
	
​
​
​
