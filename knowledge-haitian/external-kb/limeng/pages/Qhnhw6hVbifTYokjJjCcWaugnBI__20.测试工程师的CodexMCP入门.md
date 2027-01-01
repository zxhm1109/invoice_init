# 20.测试工程师的 Codex MCP 入门

- 来源: https://kxfgae3nvd.feishu.cn/wiki/Qhnhw6hVbifTYokjJjCcWaugnBI
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:18:16.583Z
- 节点类型: obj_type=22

20.测试工程师的 Codex MCP 入门​
8月18日修改
​
💡
Codex 默认只会读写项目文件。要把 Postman、Playwright、数据库、蓝湖这些测试工具接进来，得先搞懂 MCP（Model Context Protocol，模型上下文协议）——这篇只讲概念、传输方式和配置入口，不跑业务用例～​
​
​
MCP 即插即用​
​
▲ 图注：MCP 像 USB-C：测试工具即插即用​
​
​
一、🔌 MCP 是什么​
MCP（Model Context Protocol，模型上下文协议） 是一种开放协议，旨在标准化应用程序向大型语言模型（LLM）提供工具和上下文的方式。它由 Anthropic 公司建立并开源。​
你可以把它理解成「万能插头适配器」（类似 USB-C）。不同的工具（数据库、API、文件系统、浏览器等）就像不同的设备，MCP 提供了一种标准化的方式，让 LLM 可以「即插即用」地访问这些工具，而不需要为每个工具单独编写连接代码。​
​
​
概念​
​
​
说明​
​
​
Host（宿主）​
​
	
​
承载 LLM 的应用，如 Codex 客户端​
​

​
MCP Server（服务器）​
​
	
​
对接具体工具的程序，暴露可调用能力​
​

​
Tools（工具）​
​
	
​
Server 提供的操作能力，如「执行请求」「查询数据库」​
​

​
Resources（资源）​
​
	
​
可选的只读数据，如文档片段、配置说明​
​
​
​
❗
小贴士：测试工作流里，Host 通常是 Codex；Server 则是 Postman、Playwright、MySQL、蓝湖各自的 MCP 实现。​
​
​
​
二、🎯 测试工程师为什么需要 MCP​
没有 MCP 之前，每个测试工具都要单独对接，工具一升级，AI 这边的集成代码也得改。扩展成本高，团队也很难把真实在用的测试栈交给 Codex。​
