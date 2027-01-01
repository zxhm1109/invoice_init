# DeepSeek+Ollama+Chatbox本地部署实战

- 来源: https://kxfgae3nvd.feishu.cn/wiki/SpiHwZmAqiAo9ok1P4dcxZu2nRB
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:15:59.647Z
- 节点类型: obj_type=22

🚀
DeepSeek+Ollama+Chatbox本地部署实战​
2025年8月30日修改
第一步：安装Ollama​
1、进⼊Ollama官⽹https://ollama.com/download，选择合适版本进⾏下载（这⾥以windows为例）​
​
​
2、下载完成后，打开⽂件，点击install进⾏安装​
​
​
​
​
等待安装完成，可以看到电脑右下角有如下提示信息：​
​
​
3、 安装成功之后，打开CMD窗⼝（快捷键Win+R），输⼊ollama -v, 如果出现版本号就说明安装成功​
​
​
​
🦄
注意：模型默认是安装在C盘，如果C盘存储空间不够，可将C:\Users\⾃⼰电脑的⽤⼾名\.ollama下的models⽂件复制到其他盘，然后打开系统变量中的环境变量，点击新建，把变量名OLLAMA_MODELS及models⽂件位置添加进去即可。​
这样后面大模型使用过程中生成的文件就不会在C盘了，而是在你指定的module所在目录。​
​
​
​
​
​
​
​
​
​
​
​
环境变量的配置如下：​
