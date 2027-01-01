# Mac下安装与卸载教程

- 来源: https://kxfgae3nvd.feishu.cn/wiki/DwXwwN9Gui50DwkTDssczQhCnMe
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:23:49.796Z
- 节点类型: obj_type=22

🦞
Mac下安装与卸载教程​
5月12日修改
环境准备​
确保你的 Mac Pro 满足以下基础要求：​
•
macOS 版本： macOS 12+ (推荐最新系统)。​
•
Node.js： 需要 v22 或更高版本（安装脚本通常会自动处理，但建议先检查：node -v）。​
•
内存： 至少 2GB（对于 Mac Pro 来说这完全不是问题，推荐 4GB+ 以保证运行流畅）。​
​
​
如果没有node环境，需要先安装node.js，以下提供了三种方法，大家可选择最适合自己的方案去安装。​
Node环境准备​
方法一：使用 nvm（最推荐，适合开发者）​
nvm (Node Version Manager) 可以让你在电脑上安装多个版本的 Node.js。​
1.
安装 nvm： 打开终端（Terminal），复制并运行以下命令：​
​
代码块​
Bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash​
​
1.
配置环境： 安装完后，关掉终端重新打开，或者运行：​
​
代码块​
Bash
source ~/.zshrc​
​
1.
安装 Node.js： 运行以下命令安装最新的稳定版（LTS）：​
​
代码块​
Bash
nvm install --lts​
​
1.
验证：​
​
代码块​
Bash
node -v​
npm -v​
​
​
​
方法二：使用 Homebrew（最简单，适合常用 Mac 工具的用户）​
如果你电脑上已经装了 Homebrew（Mac 的包管理器），这是最快的方法。​
1.
安装 Node.js： 在终端输入：​
2.
Bash​
​
代码块​
Plain Text
brew install node​
​
1.
验证：​
2.
Bash​
