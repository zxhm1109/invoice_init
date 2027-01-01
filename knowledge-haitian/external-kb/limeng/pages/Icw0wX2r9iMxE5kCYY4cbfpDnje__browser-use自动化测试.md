# browser-use自动化测试

- 来源: https://kxfgae3nvd.feishu.cn/wiki/Icw0wX2r9iMxE5kCYY4cbfpDnje
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:24:51.026Z
- 节点类型: obj_type=22

🦋
browser-use自动化测试​
5月15日修改
什么是Browser-use​
以“纯文本形式”自动执行浏览器任务。​
怎么理解这句话？？​
首先咱们要理清一个关系，Browser-use是基于playwright的，playwright是什么？它是一个ui自动化测试框架，所以：​
1.
底层驱动​：browser-use本身并不直接控制浏览器，它作为一个高级的AI智能体（Agent）框架，将复杂的自然语言任务（如“帮我查一下天气”）​翻译成一系列具体的浏览器操作指令（如click, type_text, go_to_url等）。​
2.
执行引擎​：而这些具体的浏览器操作指令，最终是由 playwright这个强大的浏览器自动化库来执行的。您可以理解为：​
◦
browser-use= ​“大脑”​ (负责规划和决策)​
◦
playwright= ​“手脚”​ (负责执行具体操作)​
为什么选择 Playwright？​
browser-use选择 Playwright 作为底层是因为 Playwright 具有几个显著优势，非常适合自动化场景：​
◦
强大的API​：提供稳定、可靠的方法来模拟几乎所有用户操作。​
◦
自动等待机制​：能智能地等待页面元素加载完成，减少了编写复杂等待逻辑的麻烦。​
◦
多浏览器支持​：支持 Chromium（Chrome/Edge）、Firefox 和 WebKit（Safari）。​
◦
出色的调试工具​：如 playwright codegen可以录制脚本，playwright inspector可以可视化调试。​
Quickstart-快速开始​
1、轻松设置​
使用 uv 创建并激活环境（python版本要求，Python>=3.11）：​
​
🎁
uv venv --python 3.12​
​
​
🏖️
# For Mac/Linux:​
source .venv/bin/activate​
#For Windows:​
.venv\Scripts\activate​
​
ps：如果没有uv环境，请点击uv 安装好环境​
安装browser-use：​
​
📍
uv pip install browser-use​
​
安装 Chromium：​
​
⛱️
uvx playwright install chromium --with-deps​
​
2、配置大模型api_key​
​
.env文件配置你的api_key​
Plain Text
OPENAI_API_KEY=xxxxxxxxx​
​
3、运行你的第一个agent​
​
使用的openai的gpt模型​
Plain Text
​
