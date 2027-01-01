# 26.手写测试专用 Codex Skill

- 来源: https://kxfgae3nvd.feishu.cn/wiki/Ei4KwX3iAi3IrWkPoYccmLjJnVr
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:18:49.141Z
- 节点类型: obj_type=22

26.手写测试专用 Codex Skill​
8月18日修改
​
💡
这篇带你在 API 用例生成器 项目里手写 api-test-case-generator：建文件夹、写 SKILL.md、用 $ 或自然语言触发，把接口测试 SOP 变成团队可复用的用例产出器～​
​
​
api-test-case-generator 目录与 SKILL.md​
​
▲ 图注：手写 api-test-case-generator 的项目目录与 SKILL.md 三块核心​
一、✍️ 为什么测试团队先手写一个 Skill​
第一次接触 Skill，建议先亲手写一个——只有自己写过，才会真正理解 Skill 的结构、Agent 的调用方式，以及它到底能解决哪些测试问题。​
接口测试最适合当「第一份作业」：Swagger/OpenAPI 输入稳定，正常/异常/边界/鉴权四类场景固定，输出又能直接进用例库。写完后，比每次临时写 Prompt 更稳，优秀实践也能分享给团队，成为集体资产。​
​
​
✅ 手写适合什么​
•
规范已定型、字段固定​
•
用例表列名团队已对齐​
•
怕 AI 生成目录后还要大改​
​
​
🪄 什么时候别硬写​
•
还要出 Excel / Xmind 多格式​
•
不确定要不要 scripts、templates​
•
触发词和输出还在打磨​
​
​
​
❗
小贴士：个人试验可以先放 ~/.agents/skills/（Windows：%USERPROFILE%\.agents\skills\）。要进测试仓库、跟提测流程一起走，用项目级 .agents/skills/。​
​
​
​
二、📂 目标目录：先把文件夹建对​
根据 Agent Skills 规范，Skill 必须是一个文件夹。以 API 用例生成器 项目为例，推荐项目级存放，方便测试同学 clone 后共用同一套接口用例口径。​
​
项目级目录（推荐纳入 Git）​
Plain Text
复制
API用例生成器/​
└── .agents/​
    └── skills/​
        └── api-test-case-generator/​
            └── SKILL.md​
​
1.
在项目根下确认或创建 .agents/skills/​
