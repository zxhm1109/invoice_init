# 3.测试团队用 cc-switch 接入国产大模型

- 来源: https://kxfgae3nvd.feishu.cn/wiki/BijWwcOcuiX4pnkLCVtctw0Knbf
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:16:43.411Z
- 节点类型: obj_type=22

3.测试团队用 cc-switch 接入国产大模型​
8月18日修改
​
💡
这篇把 Codex 接到 DeepSeek：在 CC-Switch 里加供应商、拿 API Key、搞懂本地路由映射，并验证能对话。测试团队用国产模型，费用好控，也不用错配到 Cursor 或其他工具～​
​
​
CC-Switch 接入 DeepSeek​
​
▲ 图注：测试团队用 CC-Switch 接入 DeepSeek 的配置总览​
一、➕ 在 CC-Switch 里添加 DeepSeek​
先打开 CC-Switch。顶部应用切换栏要手动切到 Codex——第一次打开时，默认选中的可能不是 Codex。​
​
💡
注意：务必确认当前管理的是 Codex，而不是 Cursor 或其他工具，避免配置写进错误应用。测试同学如果本机同时装了好几个 AI 编辑器，这一点特别容易踩。​
​
1.
点击右上角小加号，添加新供应商​
2.
CC-Switch 内置 50 多个供应商预设（DeepSeek、Qwen、Kimi、智谱 GLM、MiniMax 等），不用手填接口地址​
3.
在预设列表里选择 DeepSeek​
4.
选完后，供应商名称、官网链接、API 请求地址会自动填充，我们只需要填 DeepSeek API Key​
团队如果后面要切 Qwen / Kimi，流程一样：先确认顶部是 Codex，再加对应预设。同一套 Codex，可以备多个供应商，方便按任务换模型（例如长日志分析换更长上下文的模型）。​
​
​
二、🔑 获取 DeepSeek API Key​
Key 在 DeepSeek 开放平台申请，和聊天网页不是同一套入口。打开 platform.deepseek.com/api_keys，登录账号（没有就先注册）。​
​
​
步骤​
​
​
操作​
​
​
查看余额​
​
	
​
登录后默认进入用量信息页，展示账户余额​
​

​
充值​
​
	
​
若无余额，左侧菜单选 充值（建议先充少量金额即可长期使用）​
​

​
创建 Key​
​
	
​
左侧菜单 → API Keys → 创建 API Key → 输入名称（如「Codex 专用」）→ 确认创建​
​
​
