# 27.开发测试流程自定义 Skill

- 来源: https://kxfgae3nvd.feishu.cn/wiki/WtqFwz6qgiV3OvkVeFDcHtXmnuf
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:18:54.684Z
- 节点类型: obj_type=22

27.开发测试流程自定义 Skill​
8月18日修改
​
💡
手写适合字段已定型的接口用例 Skill；测试流程一旦要吃 PRD、出 Excel/Xmind、还带等价类和边界值，就用 Codex 内置的 Skill Creator 走完「需求描述 → 生成 → 审查 → 测试」～​
​
​
Skill Creator 测试流程闭环​
​
▲ 图注：Skill Creator 需求描述到审查测试的闭环——测试流程自定义​
一、🧭 手写还是 Skill Creator：测试流程怎么选​
手写 api-test-case-generator 能搞懂 SKILL.md 骨架。但当 Skill 较复杂、或不确定应包含哪些文件时，手写容易卡在目录设计、触发描述和输出格式上。​
​
​
卡点​
​
​
说明​
​
​
目录结构​
​
	
​
不确定要不要加 scripts、references、templates​
​

​
SKILL.md 写法​
​
	
​
Frontmatter 字段、正文章节如何组织​
​

​
触发条件​
​
	
​
description 如何写才能被 Codex 准确匹配​
​
​
​
​
方式​
​
​
适用场景​
​
​
手写 Skill​
​
	
​
规范已定型、流程明确、字段固定​
​

​
Skill Creator​
​
	
​
结构较复杂、想法尚在打磨、需要 AI 帮你搭完整目录​
​
​
​
建议流程​
Plain Text
复制
个人试验 ──Skill Creator──► 验证可行 ──人工审查优化──► 沉淀为稳定 Skill​
​
​
✅
测试团队可以先用 Skill Creator 做出「需求文档 → 用例」原型，审查字段对齐用例库后再纳入项目 .agents/skills/，跟提测、日报共用同一套列名。​
​
​
​
二、🪄 Skill Creator 是什么​
