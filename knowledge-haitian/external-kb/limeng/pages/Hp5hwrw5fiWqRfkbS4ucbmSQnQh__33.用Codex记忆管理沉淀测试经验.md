# 33.用 Codex 记忆管理沉淀测试经验

- 来源: https://kxfgae3nvd.feishu.cn/wiki/Hp5hwrw5fiWqRfkbS4ucbmSQnQh
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:19:27.925Z
- 节点类型: obj_type=22

33.用 Codex 记忆管理沉淀测试经验​
8月18日修改
​
💡
必须遵守的测试规范，已经能写进 AGENTS.md。可还有一类东西——你习惯单文件 HTML、改完代码要中文列变更、某个环境别乱引入 React——更像工作笔记，而不是员工手册。这篇把本地 Memories 当成回忆层：搞懂原理、打开开关、用 /memories 管当前会话，并守住和 AGENTS.md 的选用边界～​
​
​
便签、手册与 Memories 对照​
​
▲ 图注：上下文便签、AGENTS.md 手册与 Memories 工作笔记对照​
一、🧠 Memories 是什么​
OpenAI 官方定义：Memories 让 Codex 把先前工作中有用的上下文带到未来任务中。 官方把它定位为「从先前工作中有用上下文的本地回忆层」——与 AGENTS.md 互补而非替代。​
本地 Memories = Codex 从符合条件的历史对话中提炼、可在后续会话复用的偏好与上下文。​
​
Memories 从历史对话到后续注入​
Plain Text
复制
历史对话（符合条件）​
        ↓​
后台提取与合并（非对话结束立刻写入）​
        ↓​
写入 ~/.codex/memories/​
        ↓​
后续会话注入已有 Memories（use_memories 开启时）​
​
​
​
比喻​
​
​
对应​
​
​
上下文​
​
	
​
本次会议便签，满了会被压缩​
​

​
AGENTS.md​
​
	
​
员工手册，你主动编写、可入库​
​

​
Memories​
​
	
​
工作笔记，Codex 从真实协作中自动整理​
​
​
​
✅
黄金法则：重要、必须长期遵守、影响代码质量 → AGENTS.md；辅助性、个人化、可容忍偏差的偏好 → Memories。​
​
​
❗
小贴士：官方建议：必须始终生效的团队/项目规则放在 AGENTS.md 或入库文档；Memories 是辅助回忆层，不能作为唯一规则来源。​
​
