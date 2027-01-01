# 30.用 playwright-cli 增强 UI 自动化测试

- 来源: https://kxfgae3nvd.feishu.cn/wiki/DyfNwAyQOiD9mHkD3s4cjpMqnvf
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:19:11.034Z
- 节点类型: obj_type=22

30.用 playwright-cli 增强 UI 自动化测试​
8月18日修改
​
💡
电商下单、ERP 审批这类长流程 UI 测试，最怕的不是「不会点浏览器」，而是十几个页面还没跑完，上下文就已经顶满。这篇带我们搞清楚 Playwright、Playwright MCP 和 Playwright CLI 的分工，并把 playwright-cli 接到测试项目里，让快照和截图落盘、按需读取～​
​
​
Playwright 引擎、MCP 与 CLI 对照​
​
▲ 图注：Playwright 引擎、MCP 全量灌入与 CLI 落盘按需读取对照​
一、🔍 长流程 UI 测试为什么容易把上下文撑爆​
行业里浏览器自动化较火的方案之一是 Playwright MCP。刚上手时很惊艳：Agent 能直接 browser_navigate、browser_click，短期探索页面很爽。​
但把它丢进真实业务回归时，痛点会很快露出来。一次导航就可能把可访问性快照和工具 Schema 全量塞进上下文，复杂任务还没跑完就已经触顶。​
​
​
痛点​
​
​
对测试项目的影响​
​
​
上下文窗口易超限​
​
	
​
电商下单、ERP 审批等长流程往往十几个页面。MCP 将 Accessibility Snapshot 和工具 Schema 全量塞入上下文，一次导航就可能消耗数千 Token​
​

​
Token 消耗高​
​
	
​
大模型按 Token 计费。MCP「全量灌入」模式下，点一次按钮可能烧掉数千 Token；官方基准显示一个标准多步骤 UI 测试会话可超过 87,000+ Token，回归成本难以承受​
​
​
​
💡
注意：UI 自动化最贵的不是「多写几条用例」，而是把完整页面状态反复灌进模型。旧状态不断累积时，后面的断言、截图、失败定位都会被挤掉。​
​
测试团队要的是可重复、可回放、可进 CI 的回归能力。上下文一爆，用例就中途停摆，缺陷证据也留不全。接下来我们换一条思路：状态先落盘，AI 再按需读取。​
​
​
二、🧩 Playwright、MCP、CLI 各自管什么​
Playwright 是微软开源的 Web 自动化框架，用代码控制 Chromium、Firefox、WebKit，模拟真实用户操作并验证页面功能。它是 Playwright CLI 与 Playwright MCP 共同的底层引擎。​
