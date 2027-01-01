# 个人开发 vs 企业部署配置差异

- 来源: https://kxfgae3nvd.feishu.cn/wiki/FJ8UwYDuiin5RDk8B8pcKJCYnZ3
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:24:22.880Z
- 节点类型: obj_type=22

🦞
个人开发 vs 企业部署配置差异​
5月12日修改
下面是 推荐 3：个人开发 vs 企业部署配置差异。​
一句话区别​
​
个人开发追求方便，企业部署追求可控。​
​
​
​
1.
Gateway 暴露方式​
个人开发​
​
代码块​
JSON
{​
  "gateway": {​
    "host": "127.0.0.1",​
    "port": 18789​
  }​
}​
​
本机使用即可。​
企业部署​
​
代码块​
JSON
{​
  "gateway": {​
    "host": "127.0.0.1",​
    "port": 18789​
  }​
}​
​
企业也建议只监听本机，再通过：​
​
代码块​
Plain Text
反向代理​
VPN​
Zero Trust​
内网网关​
​
暴露访问。​
​
​
2.
沙箱策略​
个人开发​
​
代码块​
JSON
{​
  "sandbox": {​
    "mode": "non-main",​
    "provider": "docker"​
  }​
}​
​
自己用时，主会话可以稍微放宽。​
企业部署​
​
代码块​
JSON
{​
  "sandbox": {​
​
