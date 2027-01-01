# 04-OpenClaw 源码目录结构解析（每个文件夹是干什么的）

- 来源: https://kxfgae3nvd.feishu.cn/wiki/AQf7wTf4LiMrp5kzyYkcTWh6nLh
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:24:00.798Z
- 节点类型: obj_type=22

🦞
04-OpenClaw 源码目录结构解析（每个文件夹是干什么的）​
5月12日修改
看懂源码目录结构 = 看懂项目真正架构设计。​
​
​
一、OpenClaw 仓库整体结构（核心目录）​
根据公开仓库，主目录大致如下：​
​
代码块​
Plain Text
openclaw/​
├── apps/​
├── assets/​
├── docs/​
├── extensions/​
├── .agents/​
├── .github/​
├── gateway/​
├── tools/​
├── providers/​
├── channels/​
├── cmd/​
├── scripts/​
└── config/​
​
（不同版本会变化，但核心思想类似）(GitHub)​
​
​
二、按系统架构拆解每个目录​
​
​
1.
apps/ —— 前端应用层​
这个目录通常放：​
•
Web 控制台​
•
Dashboard​
•
Chat UI​
•
Canvas 可视化界面​
•
移动端配套页面​
例如：​
​
代码块​
Plain Text
apps/​
 ├── web​
 ├── admin​
 ├── chat​
​
用途：​
让用户通过浏览器控制 OpenClaw，而不是纯命令行。​
你可以理解为：​
​
OpenClaw 的“脸”。​
​
​
​
2.
gateway/ —— 核心网关（最重要）​
这是整个系统的中枢。​
负责：​
