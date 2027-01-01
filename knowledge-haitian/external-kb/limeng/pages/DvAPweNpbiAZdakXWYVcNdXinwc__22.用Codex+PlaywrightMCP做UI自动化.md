# 22.用 Codex + Playwright MCP 做 UI 自动化

- 来源: https://kxfgae3nvd.feishu.cn/wiki/DvAPweNpbiAZdakXWYVcNdXinwc
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:18:27.291Z
- 节点类型: obj_type=22

22.用 Codex + Playwright MCP 做 UI 自动化​
10月24日修改
​
💡
接口 200 不等于页面能下单。接上 Playwright MCP（@playwright/mcp）后，可以用自然语言在 Sauce Demo 上跑登录、加购、结算，把 Web 页面层验收收进 Codex～​
​
​
Playwright MCP 跑 Sauce Demo​
​
▲ 图注：Playwright MCP 在 Sauce Demo 跑登录加购结算​
​
​
一、🎭 Playwright MCP 是什么​
Playwright MCP 是基于 Playwright 的 MCP 服务器，让 Codex 以程序化方式控制浏览器——打开页面、点击元素、输入文字、截图与断言。​
和「人在 Chrome 里点一遍」不同，它适合可重复的 E2E：先拿页面 snapshot，再按真实文案点击，最后对成功页做断言并截图留证。​
​
​
能力​
​
​
示例​
​
​
打开页面​
​
	
​
访问 https://www.saucedemo.com/​
​

​
获取页面结构​
​
	
​
获取可交互元素快照（snapshot）​
​

​
点击与输入​
​
	
​
登录、加购、填写结算表单​
​

​
断言​
​
	
​
检查购物车角标、下单成功页文案​
​

​
截图留证​
​
	
​
对关键步骤截图保存​
​
​
​
❗
小贴士：在 设置 → MCP 服务 以本地 STDIO 添加服务器。演示站是 https://www.saucedemo.com/。​
​
​
​
二、🧰 准备工作​
Playwright 要拉浏览器内核。Node / npx 不对，或演示站打不开，后面都会表现为「MCP 配了但跑不起来」。​
