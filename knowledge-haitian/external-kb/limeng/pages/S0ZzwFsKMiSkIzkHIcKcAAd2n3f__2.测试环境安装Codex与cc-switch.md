# 2.测试环境安装 Codex 与 cc-switch

- 来源: https://kxfgae3nvd.feishu.cn/wiki/S0ZzwFsKMiSkIzkHIcKcAAd2n3f
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:16:38.020Z
- 节点类型: obj_type=22

2.测试环境安装 Codex 与 cc-switch​
9月6日修改
​
💡
这篇只做一件事：把测试机上的 Codex 和 CC-Switch 装好并验证。先不配模型、不写用例。装完，后面才能用国产大模型帮我们做接口用例、回归脚本和缺陷分析～​
​
​
安装 Codex 与 CC-Switch​
​
▲ 图注：测试环境安装 Codex 与 CC-Switch 总览​
一、⬇️ 下载并安装 Codex​
测试电脑要先有 Codex 本尊。从 2026 年 7 月 10 日起，原本独立的 Codex 桌面客户端已取消，合并进 ChatGPT 桌面客户端。我们按官网当前入口下载即可。​
1.
打开浏览器，访问 Codex 官方下载页 https://chatgpt.com/zh-Hans-CN/download/​
2.
网站会自动识别操作系统：Windows 点 Download for Windows；macOS 点 Download for Mac​
​
💡
注意：务必从官网下载，不要用第三方下载站，以免版本过旧或安装包被篡改。除非系统盘很紧，建议保持默认安装路径，后面排查问题和常见方案才对得上。​
​
1.
双击下载的安装包​
2.
保持默认配置，依次点击 Next → Install → Finish​
3.
装完通常会自动启动；没有的话，到开始菜单搜索 Codex（或 ChatGPT 桌面端）手动打开​
​
​
确认项​
​
​
成功标志​
​
​
Codex 启动​
​
	
​
能够正常打开应用​
​

​
安装验证​
​
	
​
看到登录界面即表示安装成功​
​
​
​
❗
小贴士：我们会通过 CC-Switch 接入国产大模型，现阶段无需登录 OpenAI。看到登录页就够了，先别卡在账号上。​
​
对测试团队来说：每人装一份本地客户端，模型账号可以后面用团队的 DeepSeek / Qwen Key 统一接，不必人人申请海外账号。接下来装「模型遥控器」CC-Switch。​
​
​
二、🔀 为什么测试环境还要装 CC-Switch​
Codex 默认连的是 OpenAI 官方模型。测试项目里我们更常接 DeepSeek、Qwen 这类国产大模型：费用好控、网络更稳，也方便团队共用。​
