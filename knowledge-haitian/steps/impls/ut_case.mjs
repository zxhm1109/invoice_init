// 海天 UT 层单条可执行片段：按 args.utId 执行知识库 cases/unit/<utId>.yaml 对应用例
// 用例真源：qa/knowledge-haitian/cases/unit/UT-*.yaml（逐字导入，断言原文见 AITF 用例 kbSource）
// Oracle 真源：requirements/source/CTRM需求与GAP改造说明书_20261215.md 第三章公式
// 输出契约：ok + assertions[]（name/pass/expected/actual），供 AITF 报告逐断言展示
import { runUtReal } from './ut_real_suite.mjs';

export default async function run(ctx = {}, args = {}) {
  if (!args.utId) return { ok: false, reason: '缺少 args.utId', assertions: [] };
  return runUtReal(args.utId);
}
