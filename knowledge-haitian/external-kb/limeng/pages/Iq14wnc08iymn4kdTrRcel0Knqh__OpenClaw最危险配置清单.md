# OpenClaw 最危险配置清单

- 来源: https://kxfgae3nvd.feishu.cn/wiki/Iq14wnc08iymn4kdTrRcel0Knqh
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:24:17.287Z
- 节点类型: obj_type=22

🦞
OpenClaw 最危险配置清单​
5月12日修改
1.
Gateway 监听公网​
危险配置：​
​
代码块​
JSON
{​
  "gateway": {​
    "host": "0.0.0.0",​
    "port": 18789​
  }​
}​
​
风险：外部机器可能连接你的 OpenClaw Gateway。​
建议：​
​
代码块​
JSON
{​
  "gateway": {​
    "host": "127.0.0.1"​
  }​
}​
​
​
​
2.
关闭沙箱​
危险配置：​
​
代码块​
JSON
{​
  "sandbox": {​
    "mode": "off"​
  }​
}​
​
风险：AI 工具可能直接操作宿主机文件和命令。​
建议：​
​
代码块​
JSON
{​
  "sandbox": {​
    "mode": "all",​
    "provider": "docker"​
  }​
}​
​
​
​
3.
Shell 直接跑在宿主机​
危险配置：​
​
代码块​
JSON
{​
  "tools": {​
    "exec": {​
      "enabled": true,​
      "host": "host"​
    }​
  }​
}​
​
