# AI web自动化测试（Cursor+playwright-mcp）

- 来源: https://kxfgae3nvd.feishu.cn/wiki/ZpZswCoULiWZf4kxNAYcASEGntf
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:21:02.771Z
- 节点类型: obj_type=22

🥗
AI web自动化测试（Cursor+playwright-mcp）​
8月25日修改
什么是Playwright​
Playwright是由微软开发的实现Web UI自动化测试的工具库，相比于selenium，playwright支持脚本录制，对于编写自动化代码更加轻松​
playwright-mcp​
Playwright MCP 是微软推出的轻量级浏览器自动化工具，基于 Model Context Protocol(MCP)协议。工具基于 Playwright 的可访问性树实现与网页的交互，无需依赖视觉模型或截图，适合与大语言模型(LLM)结合使用。Playwright MCP支持多种浏览器(如 Chrome、Firefox、WebKit)，提供丰富的交互功能，如点击、拖动、输入文本等。​
应用场景​
•
自动化测试:编写测试脚本，覆盖功能测试、回归测试，集成到持续集成(CI)流程，提高软件质量和开发效率。​
•
网页自动化操作:自动抓取网页数据、填写表单、执行重复性任务，如定时更新网页内容，减少人工操作。与大语言模型集成:结合大语言模型(如 GPT、Claude)，基于结构化数据实现智能交互，辅助开发、智能客服等。​
项目地址：https://github.com/microsoft/playwright-mcp​
Playwright MCP的主要功能​
•
结构化数据交互:支持大语言模型(LLM)基于文本和结构化数据与网页交互，无需视觉型。​
•
丰富的交互功能:支持多种交互操作，如点击、拖动、悬停、输入文本、选择下拉选项、上传文件等。​
•
多种浏览器支持:支持 Chrome、Firefox、WebKit 等主流浏览器。​
•
灵活的配置选项:支持持久化用户配置文件和独立会话模式，根据需要保存或隔离浏览器状态。​
•
网络请求和资源管理:支持捕获网络请求、保存页面为 PDF、获取控制台消息等。​
•
集成与扩展:支持与 VS Code、Cursor、Windsurf、Claude Desktop 等工具集成，支持基于 Docker 运行。​
•
测试支持:提供生成 Playwright 测试脚本的功能，方便自动化测试。​
•
无头模式与有头模式:Playwright MCP 支持无头模式(headless)和有头模式(headed)运行。无头模式下，浏览器在后台运行，不显示界面:有头模式显示浏览器界面。​
​
🐵
Playwright MCP的技术原理​
Playwright:Playwright 是用在自动化 Chromium、firefox 和 WebKit 浏览器的跨平台框架。框架提供强大的API，用在控制浏览器和页面操作。​
Model Context Protocol (MCP):MCP 是一种协议，用在在自动化工具和语言模型之间传输结构化数据。Playwright MCP 实现该协议，让语言模型能用可访问性树与网页交互，而无需依赖视觉模型。​
可访问性树:Plavwright MCP 用 Playwright 的可访问性树捕获页面的结构化快照。快照用文本和结构化数据的形式表示页面元素，让语言模型能理解页面内容执行操作。​
​
Cursor配置Playwright MCP​
​
代码块​
JSON
{​
  "mcpServers": {​
     "playwright": {​
      "command": "cmd /c npx",​
      "args": [​
        "@playwright/mcp@latest"​
      ]​
    }​
  }​
}​
​
