# 19.用 Codex 桌面自动化跑手工测试

- 来源: https://kxfgae3nvd.feishu.cn/wiki/BK13wjYsNi8jJdknXWjcZVtpnLe
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:18:11.199Z
- 节点类型: obj_type=22

19.用 Codex 桌面自动化跑手工测试​
8月18日修改
​
💡
没有 API、只能点界面的桌面软件，手工回归最耗人。这篇带你用 Computer Use 让 Codex 看见屏幕、移动鼠标、点击按钮、输入文字，把计算器、记事本这类 GUI 手工测试交给它按用例执行～​
​
​
Computer Use 场景选型​
​
▲ 图注：Computer Use 与 @Browser、Chrome 的测试场景选型​
​
​
一、🖱️ Computer Use 是什么​
Computer Use 让 Codex 不再只读写代码，而是能在你的电脑上像测试工程师一样操作 GUI：看见屏幕、移动鼠标、点击按钮、输入文字，直接驱动各类桌面应用。​
对手工测试来说，它解决的是「无接口、只能靠界面操作」的 PC 客户端。你给出测试步骤和预期结果，它按步骤点、再对照屏幕验收。​
​
​
能力​
​
​
适用测试场景​
​
​
@Browser​
​
	
​
Codex 内置浏览器，用于 localhost 调试验收​
​

​
Chrome 插件​
​
	
​
操作 Chrome 浏览器中的网页​
​

​
Computer Use​
​
	
​
任意桌面应用、跨窗口 GUI 操作​
​
​
​
❗
小贴士：选型顺序很简单——本机网页预览走 @Browser，Chrome 里的公网页走 Chrome 插件，桌面客户端才上 Computer Use。​
​
​
​
二、⚙️ 安装与启动​
插件装好但没启用，或旧对话里上下文太杂，都会让 Computer Use 调不起来。我们按安装 → 确认开关 → 新开任务的顺序走。​
2.1 安装​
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
插件目录 → Computer Use（或「电脑」）→ 安装​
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
