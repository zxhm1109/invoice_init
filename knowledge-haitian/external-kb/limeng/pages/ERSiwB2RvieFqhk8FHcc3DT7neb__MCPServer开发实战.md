# MCP Server开发实战

- 来源: https://kxfgae3nvd.feishu.cn/wiki/ERSiwB2RvieFqhk8FHcc3DT7neb
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:22:11.583Z
- 节点类型: obj_type=22

🔕
MCP Server开发实战​
2025年9月23日修改
MCP Server 关键概念​
MCP 服务器可以提供三种主要类型的功能：​
资源：Resource，客户端可以读取的类似文件的数据（例如 API 响应或文件内容）​
工具：Tool，可由 LLM 调用的函数（经用户批准）​
提示：Prompt，预先编写的模板，帮助用户完成特定任务​
但是当前的 MCP Server 主要聚焦于提供各种不同功能的工具，用户可以通过编写工具来提供 AI 更多与现实交互的能力。​
工具即为函数，定义一个工具通常需要包含以下必须的属性：​
函数描述：函数本身具备的具体功能及使用场景​
函数参数：调用该函数所需的参数定义（参数的类型、描述及是否必填等信息）​
MCP 开发核心流程​
环境配置​
安装 Python 3.8+并配置虚拟环境（推荐使用uv工具管理依赖）​
安装 MCP SDK：pip install mcp[cli] 或 uv add "mcp[cli]"​
开发工具选择：支持 Claude Desktop、Cherry Studio 等 MCP 客户端​
服务器开发​
基础架构：使用FastMCP类快速搭建服务框架（示例代码）：​
​
代码块​
Python
from mcp.server.fastmcp import FastMCP​
mcp = FastMCP("MyApp", host="0.0.0.0", port=8080)​
@mcp.resource(path="/weather")​
def get_weather(city: str):​
​
功能扩展：​
客户端集成​
配置文件设置：在客户端（如 Claude Desktop）的claude_desktop_config.json中添加服务路径​
通信协议：支持 SSE（Server-Sent Events）和 JSON-RPC 2.0​
开发示例​
完整开发示例可参考 GitHub 开源项目：github.com​
安全检查​
MCP 安全检查清单： https://github.com/slowmist/MCP-Security-Checklist​
