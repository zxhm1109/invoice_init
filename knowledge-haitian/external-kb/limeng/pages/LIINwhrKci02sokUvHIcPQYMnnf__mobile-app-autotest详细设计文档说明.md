# mobile-app-autotest 详细设计文档说明

- 来源: https://kxfgae3nvd.feishu.cn/wiki/LIINwhrKci02sokUvHIcPQYMnnf
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:26:44.443Z
- 节点类型: obj_type=22

🌟
mobile-app-autotest 详细设计文档说明​
6月17日修改
一、文档结构​
​
Skill 目录结构​
​
▲ 图注：mobile-app-autotest Skill 目录结构​
​
标准目录树
Plain Text
复制
.cursor/skills/mobile-app-autotest/​
├── SKILL.md                          # 八步交付工作流与触发词​
├── 使用说明.md​
├── scripts/​
│   ├── check_mobile_env.sh           # 环境体检（Shell）​
│   └── scaffold_manifest.py          # 测试清单草稿（Python）​
├── assets/templates/​
│   ├── capability.android.json​
│   └── capability.ios.json​
└── references/​
    ├── delivery-guide.md​
    ├── runtime-targets.md​
    ├── platform-android.md / platform-ios.md​
    ├── hybrid-webview.md​
    ├── fault-diagnosis.md​
    ├── app-test-manifest-contract.md​
    ├── quality-rubric.md​
    ├── glossary-zh.md​
    ├── ci-pipeline-snippets.md​
    ├── cross-framework-notes.md​
    └── stacks/  (java / python / js / ts)​
​
SKILL.md：定义八步交付闭环、定位金字塔、运行面决策、质量门禁与完成定义。​
scripts/：环境体检与 manifest 草稿生成，无第三方依赖。​
references/：分平台、分语言、排障与 CI 参考；Agent 按需加载。​
assets/templates/：Android / iOS Capabilities JSON 模板。​
二、整体架构解读​
​
八步交付闭环​
​
