# 31.把 Playwright 封装成测试 Skill

- 来源: https://kxfgae3nvd.feishu.cn/wiki/BnfmwF5bsikMujkWV48c6FKZnOd
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:19:16.550Z
- 节点类型: obj_type=22

31.把 Playwright 封装成测试 Skill​
8月18日修改
​
💡
CLI 命令会敲，还不够。测试同学每次都手写 open / snapshot / click，回归一多就散架。这篇把官方配套 Skill 装进 Codex，让自然语言变成可编排的 UI 自动化，并跑通 Sauce Demo 登录、加购、结算，最后把结果沉淀成 PO 分层脚本～​
​
​
用 Skill 编排 playwright-cli​
​
▲ 图注：用 Skill 把自然语言测试目标编排成 playwright-cli​
一、📘 为什么 CLI 还要再包一层 Skill​
每条 playwright-cli 都靠人工输入时，Agent 缺一份操作手册。它不知道何时用 open / snapshot / click，Ref 编号要从哪份快照文件读，以及何时开有头、何时落盘截图。​
Skill 就是这份手册。安装后，我们只需用自然语言描述测试目标，Codex 按 SKILL.md 编排 CLI，无需每次手写命令，也无需配置 MCP JSON。​
​
​
✋ 只有 CLI​
•
🧑‍💻 每步命令自己敲​
•
📄 Ref 要从快照里人肉找​
•
⚠️ 规范写在聊天里，下一轮就丢​
​
​
🧰 CLI + Skill​
•
🗣️ 用自然语言描述测试目标​
•
📖 Agent 按 SKILL.md 选命令​
•
💾 按需读磁盘 YAML，再输出脚本​
​
​
​
❗
小贴士：Skill 管的是「这类 UI 测试怎么做」——触发场景、步骤、输出格式。团队级语言、安全红线不要塞进每个 Skill，那是 AGENTS.md 的事。​
​
手册要先落到 Codex 能扫描到的目录。我们先安装官方配套 Skills，确认插件列表里真的加载了 playwright-cli。​
​
​
二、📦 安装配套 Skills 并确认加载​
在项目目录或全局安装官方 Skill：​
​
安装 playwright-cli 配套 Skills​
Bash
复制
playwright-cli install --skills​
​
该命令将 SKILL.md 及参考文档复制到 Skill 目录（如项目 .agents/skills/playwright-cli/ 或 ~/.agents/skills/playwright-cli/）。如果没有放到该目录下，我们可以手动拷贝过去。​
