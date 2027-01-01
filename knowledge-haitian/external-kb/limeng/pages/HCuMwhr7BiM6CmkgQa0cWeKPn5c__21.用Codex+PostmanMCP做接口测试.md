# 21.用 Codex + Postman MCP 做接口测试

- 来源: https://kxfgae3nvd.feishu.cn/wiki/HCuMwhr7BiM6CmkgQa0cWeKPn5c
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:18:21.943Z
- 节点类型: obj_type=22

21.用 Codex + Postman MCP 做接口测试​
12月3日修改
​
💡
接口测试不必先打开 Postman 点来点去。接上 Postman MCP 后，可以在 Codex 里用自然语言管理集合、环境和请求，对照 swagger.json 做接口层验证～​
​
​
Postman MCP 接入​
​
▲ 图注：Postman MCP 把工作空间、集合、环境接进 Codex​
​
​
一、📬 Postman MCP Server 是什么​
Postman MCP Server 是 Postman 官方实现的 MCP 服务器，用于连接 AI 编程助手（含 OpenAI Codex）到你的 Postman 工作空间、集合、规范与环境。​
对接口测试来说，它把「选 Collection → 选环境 → 发请求 → 看响应」收进对话。你描述要跑哪条用例，Codex 去调 Postman 的能力。​
​
​
能力​
​
​
示例​
​
​
管理集合​
​
	
​
创建、导入、列出 Collection​
​

​
操作环境​
​
	
​
读取与修改变量​
​

​
管理工作空间​
​
	
​
浏览工作空间资源​
​

​
评估 API​
​
	
​
执行请求、查看响应​
​

​
代码生成​
​
	
​
从 API 定义生成客户端代码（Code 模式）​
​
​
​
❗
小贴士：本地 STDIO 方式添加服务器，并配合项目里的 postman_collection.json 与 swagger.json 做接口层验证。​
​
​
​
二、🔑 准备工作：生成 Postman API Key​
本地 STDIO 服务器需通过 API Key 进行身份认证。没有 Key，Server 起得来也调不了你的工作空间。​
​
​
步骤​
​
​
操作​
​
​
1​
​
	
​
登录 Postman 账户​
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
​
	
​
​
​
