# AITS系统详细设计方案

- 来源: https://kxfgae3nvd.feishu.cn/wiki/QFXUw2Pl1i7ydzkYLnNcDVWmnyf
- 知识库: 零檬软件测试+AI知识库全栈版（互联网公开）
- 抓取时间: 2026-12-28T16:24:45.623Z
- 节点类型: obj_type=22

📎
AITS系统详细设计方案​
AITS（AI-empowered Intelligent Testing System）详细设计方案 ​
文档版本：v2.0​
更新日期：2026-05-15​
​
​
目录​
1.
项目概述与愿景​
2.
技术栈选型​
3.
平台架构设计​
4.
核心功能模块​
5.
AI 智能体清单​
6.
监控与可观测性​
7.
通知体系​
8.
部署与运行​
9.
v1 → v2 升级对照表​
​
​
1. 项目概述与愿景​
1.1 项目简介​
AITS 是一个面向软件测试全流程的 AI 赋能一体化测试平台。它将先进的 AI 智能体（Agent）与传统自动化测试方法深度融合，覆盖 API 接口、Web UI、移动端 App、性能压测 四大测试域，致力于解决脚本维护成本高、用例设计覆盖率不足、缺陷定位困难、性能瓶颈分析复杂等行业痛点。​
相比早期版本（v1），v2 在以下方面实现了实质性升级：​
•
测试域扩展：在 API + Web 之外，新增 移动端 App 测试（基于 Sonic Spring Cloud 微服务集群）与 性能测试（Locust + Prometheus + Grafana）​
•
AI 编排升级：从单一 LangChain Chain 模式升级为 LangGraph 1.x 多智能体编排，落地 7 个独立 Agent​
•
协议扩展：原生支持 MCP（Model Context Protocol），可挂接外部工具能力​
•
可观测性：新增 Prometheus + Grafana 指标监控、AI 性能诊断、定时告警闭环​
•
通知中心：构建多渠道（钉钉 / 企微 / 飞书 / 邮件）+ 项目级接收人的通知体系​
1.2 核心理念​
​
​
理念​
​
	
​
说明​
​

​
AI-Driven​
​
	
​
从需求理解、用例生成、脚本编写、执行自愈到结果诊断，全流程引入 LangGraph 多智能体​
​

​
Low-Code / No-Code​
​
	
​
自然语言生成、可视化场景编排、Postman 一键导入翻译，降低使用门槛​
​

​
All-in-One​
​
	
​
API + Web + 移动 + 性能 一体化，打破测试资产孤岛​
​

​
Scalable & Integrable​
​
	
​
微服务 + 可插拔 Agent + MCP 工具协议 + 多 LLM 供应商，便于扩展与集成​
​
​
1.3 目标用户与核心价值​
•
测试工程师（QA Engineers）：日常自动化测试设计、执行与分析的核心入口​
•
测试经理（QA Managers）：通过仪表盘与报告体系监控质量、效率与覆盖率​
•
开发工程师（Developers）：查看 AI 诊断报告，快速定位与修复缺陷​
•
运维工程师（SRE）：基于 Prometheus + Grafana 进行性能基线管理与告警闭环​
1.4 v2 升级摘要​
