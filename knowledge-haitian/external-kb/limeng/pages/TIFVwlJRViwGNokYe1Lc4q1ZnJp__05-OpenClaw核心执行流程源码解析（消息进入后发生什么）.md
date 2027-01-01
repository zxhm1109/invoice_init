# 05-OpenClaw 核心执行流程源码解析（消息进入后发生什么）

- 来源: https://kxfgae3nvd.feishu.cn/wiki/TIFVwlJRViwGNokYe1Lc4q1ZnJp
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:24:06.430Z
- 节点类型: obj_type=22

🦞
05-OpenClaw 核心执行流程源码解析（消息进入后发生什么）​
5月12日修改
下面按**“一条消息进入后发生什么”**来拆 OpenClaw 核心执行流程。​
​
代码块​
Plain Text
用户消息​
  ↓​
Channel Adapter​
  ↓​
Gateway Control Plane​
  ↓​
Session Resolver​
  ↓​
Agent Runtime​
  ↓​
Prompt / Memory / Tools 组装​
  ↓​
LLM 推理​
  ↓​
Tool Call 执行​
  ↓​
状态持久化​
  ↓​
回复原渠道​
​
1.
消息先进入 Channel Adapter​
消息可能来自：​
•
WhatsApp​
•
Telegram​
•
Slack​
•
Discord​
•
iMessage​
•
Web UI​
•
CLI​
•
手机 App​
OpenClaw 的 Channel Adapter 会把不同平台的消息统一成内部格式，包括文本、附件、回复上下文、发送人身份等。适配器还负责鉴权、访问控制、出站格式化等。(Paolo Perazzo)​
2.
Gateway 接管路由​
OpenClaw 的核心中枢是 Gateway，源码位置主要在：​
​
代码块​
Plain Text
src/gateway/server.ts​
​
Gateway 默认运行在本地 127.0.0.1:18789，本质是一个 WebSocket 控制平面。它接收来自渠道、Web UI、CLI、移动端节点的连接，然后统一管理消息路由、会话、状态、健康检查和事件订阅。(Paolo Perazzo)​
你可以把 Gateway 理解成：​
​
OpenClaw 的“总调度台”。​
​
3.
做安全检查与会话解析​
消息进入后，不会马上丢给模型。​
Gateway / Runtime 会先判断：​
​
代码块​
Plain Text
这个人是谁？​
来自哪个渠道？​
​
