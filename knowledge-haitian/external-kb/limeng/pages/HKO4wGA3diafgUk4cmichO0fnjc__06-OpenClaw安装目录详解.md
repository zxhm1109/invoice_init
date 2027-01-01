# 06-OpenClaw安装目录详解

- 来源: https://kxfgae3nvd.feishu.cn/wiki/HKO4wGA3diafgUk4cmichO0fnjc
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:24:11.921Z
- 节点类型: obj_type=22

🦞
06-OpenClaw安装目录详解​
5月12日修改
安装完成后，重点看这几个目录：​
​
代码块​
Plain Text
~/.openclaw/​
├── openclaw.json​
├── workspace/​
├── credentials/​
├── agents/​
├── skills/​
├── logs/​
└── cache/​
​
1. ~/.openclaw/：OpenClaw 的本地家目录​
这是安装后最核心的位置，用来放配置、凭据、会话、工作区等。官方文档也说明：~/.openclaw/ 主要存储 config、credentials、sessions，而 workspace 是 agent 的工作目录。(OpenClaw)​
你可以把它理解为：​
​
OpenClaw 的“本地大本营”。​
​
​
​
2. openclaw.json：主配置文件​
通常路径：​
​
代码块​
Plain Text
~/.openclaw/openclaw.json​
​
主要配置：​
​
代码块​
Plain Text
默认模型​
API Key 引用​
Gateway 端口​
Channel 配置​
Agent 配置​
Sandbox 策略​
Workspace 路径​
​
这是最重要的配置文件之一，改错后 OpenClaw 可能启动失败。​
​
​
3. workspace/：AI 的工作区​
常见路径：​
​
代码块​
Plain Text
~/.openclaw/workspace/​
​
这是 Agent 默认操作文件的地方。文件工具会优先围绕 workspace 工作。官方文档强调：workspace 是 agent 的 home，是文件工具和 workspace context 使用的唯一工作目录；但它不是严格沙箱，除非你额外启用 sandbox。(OpenClaw)​
这里可能放：​
​
代码块​
Plain Text
AGENTS.md​
SOUL.md​
MEMORY.md​
TOOLS.md​
输出文件​
临时任务文件​
​
