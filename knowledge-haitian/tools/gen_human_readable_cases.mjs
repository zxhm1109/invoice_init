// 海天核心用例集人读版生成器：cases/formal/*.yaml → reports/海天恒创CTRM一期_核心用例集_人读版_V1.5_20261231.md
// 与 YAML 一一对应（status: retired 只列入附录退役清单）；机器执行以 YAML 为准。用法：node qa/knowledge-haitian/tools/gen_human_readable_cases.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYaml } from '../../../ai-test-framework/core/yamlite.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KB = path.resolve(HERE, '..');
const OUT = path.join(KB, 'reports/海天恒创CTRM一期_核心用例集_人读版_V1.5_20261231.md');

const MODULES = [
  ['CT', '合同管理'], ['FP', '期现管理'], ['DH', '提货管理'], ['WL', '物流管理'], ['ST', '仓储与库存'],
  ['BL', '账单与资金财务'], ['IN', '发票管理'], ['CU', '客商与账户体系'], ['MD', '基础主数据与市场价格'],
  ['SY', '组织权限与 OA 平台'], ['RG', '存量功能回归'], ['E2E', '端到端黄金链路'], ['NF', '非功能基线'],
];

const files = fs.readdirSync(path.join(KB, 'cases/formal')).filter(f => /^TC-[A-Z0-9]+-\d{2,3}[A-Z]?\.yaml$/.test(f)).sort();
const byMod = {};
const retired = [];
for (const f of files) {
  let y; try { y = parseYaml(fs.readFileSync(path.join(KB, 'cases/formal', f), 'utf8')); } catch { continue; }
  if (y.status === 'retired') { retired.push(y); continue; }
  const mod = /^TC-E2E-/.test(f) ? 'E2E' : /^TC-(A11Y|CP|PERF|REL)-/.test(f) ? 'NF' : (y.module || 'XX');
  (byMod[mod] = byMod[mod] || []).push(y);
}
for (const k of Object.keys(byMod)) byMod[k].sort((a, b) => a.id.localeCompare(b.id));
retired.sort((a, b) => String(a.id).localeCompare(String(b.id)));
const arr = x => Array.isArray(x) ? x : typeof x === 'string' ? [x] : [];

const pending = y => y.pending === true || (y.assertions || []).every(a => a.oracle?.kind === 'exploratory');
const pendTag = y => {
  const m = (y.pending_ref || '').match(/D-\d+/) || ((y.assertions || []).map(a => a.expr || '').join(' ').match(/D-\d+/));
  return m ? `需求待定（${m[0]}）` : (pending(y) ? '需求待定' : '否');
};

const esc = s => String(s ?? '').replace(/\|/g, '\\|');
const lines = [];
lines.push('# 海天恒创 CTRM 一期 · 核心测试用例集（人读版）');
lines.push('');
lines.push('| 文档控制 | |');
lines.push('|---|---|');
lines.push(`| 版本 | V1.5（2026-12-31 下午按用户两项裁决更新：提货单取消回退/作废（重写 TC-DH-012/013/028、微调 TC-DH-019）、合同作废新增关联账单状态门（补强 TC-CT-029、TC-CT-046），用例计数不变；上一版 V1.4（2026-12-31 按 07 发票管理 V1.1 与 09 银行流水过滤专项 CR-010 更新：新增电税局直导/折扣行合并/预览过滤/尾差收口/销项 FINAL 幂等/个人普票 5 条与 CR-010 银行流水三层过滤/50 其他流水/权限隔离/闭环操作/覆盖保护 6 条，重写 TC-IN-003 为 3 级极简匹配引擎并退役 TC-IN-012（D-21 关闭）；上一版 2026-12-30 按 01～08 定稿真源与 genmini 评审报告从 YAML 源头整改：清零 430 处控件占位、1113 处错注路由、12 处「生效后后」、10 条活跃质检单用例、电子合同 PDF 生成与独立应收台账；清零 21 项已定案 + 2 项暂缓关闭 \`D-xx\`，仅保留 12 项确属未决；新增 16 条覆盖真空与 SIT 高危缺陷回归用例；NF 用例分层与精度校准；累计退役 ${retired.length} 条。L1 规则单元 36 条、L2 接口契约 29 条见 \`cases/unit/\` 与 \`cases/contract/\`） |`);
lines.push(`| 日期 | ${new Date().toISOString().slice(0, 10)} |`);
lines.push('| 性质 | 核心用例人读版——供需求评审、业务确认、手工/半自动执行使用；机器执行格式见 `cases/formal/`（与本文有效用例一一对应） |');
const total = Object.values(byMod).reduce((n, a) => n + a.length, 0);
lines.push(`| 覆盖 | ${MODULES.filter(([m]) => byMod[m]).length} 个模块 ${total} 条有效核心用例（另退役 ${retired.length} 条，见附录） |`);
lines.push('');
lines.push('## 0. 阅读说明');
lines.push('');
lines.push('- **用例状态**：以 YAML `status` 为准（开发未落地阶段多为草稿；`pending: true` 表示整体待开发/待确认后转可执行）。`status: retired` 的用例不进入正文，仅在附录保留退役追溯。`执行记录`表留空待执行阶段填写。');
lines.push('- **2026-12-30 定稿口径**：OA 强管控——首次 `APPROVAL` 回调即生效、`ARCHIVE` 补归档；CR-009 合同资金对象使货票流（交易对手方）与资金流（`fund_customer_id`）解耦；期现含税手数 `HALF_UP(apply_num / (future_rate * (1 + tax_rate)), 0)`；库存变更单（含调拨）同仓一步直达、跨仓 `1:N` 分批；银行流水 `40 无需认领`；基础主数据全域启停与 `dbb_stock_location`。');
lines.push('- **需求待定**：标「需求待定（D-xx）」的用例，对应断言为 exploratory，不计通过率；仅保留 12 项确属未决/后置联调项（D-03/04/09/11/15/18/21/29/30/31/36/39），其余已定案或随一期暂缓关闭的 D-xx 已清零并升级为 spec/rule。');
lines.push('- **用户裁决（2026-12-30）**：`dbp_bank_flow` 去掉 `exchange_code`（交易所身份由 `customer_id` 关联「期货交易所」类型客商承载）；保留文档中心 `REQ-11-07`（`sys_file_business` 仅维护 `file_category`，支持按 `contract_code / root_id` 跨单据汇总查询与下载，不维护签章状态、不做契约锁推送）。');
lines.push('- **REQ 编号基准**：以 `requirements/source/CTRM需求与GAP改造说明书_20261215.md` 84 项 REQ（REQ-01-01～11-09）为唯一编号基准，`REQ-01-07~11`、`REQ-02-05~06`、`REQ-03-10`、`REQ-04-05` 均为有效编号；`REQ-07-09`（独立应收台账）按 06 V1.1 确认一期取消。');
lines.push('- **追溯**：每条用例标注 REQ 编号与 oracle 来源；关联需求以「【XX 关联】」前缀标出（如 REQ-09 客商主档与银行账户）。');
lines.push('- **优先级与重要度**：`priority` P0 冒烟 / P1 正向 / P2 反向 / P3 其他场景；`criticality` A 能用 / B 正确 / C 健壮（C 档一律进回归必跑）。');
lines.push('');
lines.push('## 1. 用例总览');
lines.push('');
lines.push('| 模块 | 有效用例数 | 需求待定 | 编号范围 |');
lines.push('|---|---:|---:|---|');
const rangeOf = arr => {
  const byPrefix = {};
  for (const y of arr) {
    const p = String(y.id || '').replace(/-\d+[A-Z]?$/, '-*');
    byPrefix[p] = (byPrefix[p] || 0) + 1;
  }
  return Object.entries(byPrefix).sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p}(${n})`).join(' / ');
};
for (const [m, name] of MODULES) {
  const arr = byMod[m] || [];
  if (!arr.length) continue;
  const p = arr.filter(pending).length;
  lines.push(`| ${name} | ${arr.length} | ${p} | ${rangeOf(arr)} |`);
}
lines.push('');

let sec = 2;
for (const [m, name] of MODULES) {
  const list = byMod[m] || [];
  if (!list.length) continue;
  lines.push(`## ${sec}. ${name}（${m}）`);
  lines.push('');
  sec++;
  for (const y of list) {
    lines.push(`### ${y.id}　${y.title}`);
    lines.push('');
    lines.push(`- **层/级别**：${y.layer} / ${y.priority} / ${y.criticality}　**状态**：${y.status}${y.pending ? '（待开发/待确认）' : ''}　**追溯**：${arr(y.req).join(', ')}`);
    if (y.pending_ref) lines.push(`- **待确认**：${y.pending_ref}`);
    lines.push('- **前置条件**：');
    for (const p of arr(y.preconditions)) lines.push(`  - ${p}`);
    lines.push(`- **数据准备**：${arr(y.data?.needs).join('；')}`);
    lines.push('- **操作步骤**：');
    (y.steps || []).forEach((s, i) => lines.push(`  ${i + 1}. ${s.action || s}`));
    lines.push('- **终态断言**：');
    for (const a of (y.assertions || [])) {
      const o = a.oracle || {};
      lines.push(`  - ${a.expr}（oracle：${o.kind || '-'}｜${o.ref || '-'}${o.note ? '，' + o.note : ''}）`);
    }
    lines.push(`- **需求待定**：${pendTag(y)}`);
    lines.push('');
    lines.push('| 执行记录 | |');
    lines.push('|---|---|');
    lines.push('| 执行人/日期 | |');
    lines.push('');
  }
}
lines.push(`## ${sec}. 附录：退役用例清单（${retired.length} 条）`);
lines.push('');
lines.push('按 2026-12-30 定稿口径与核心用例集评审意见 P0-1 / P0-3 / P1-1 / P0-8 退役，保留 ID、理由与替代映射供追溯；机器 YAML 中保留 `status: retired`，不再进入执行集。');
lines.push('');
lines.push('| 用例 ID | 退役原因 | 替代映射 / 追溯 |');
lines.push('|---|---|---|');
for (const y of retired) lines.push(`| ${y.id} | ${esc(y.retired_reason || '口径已由定稿用例覆盖')} | ${esc(y.retired_ref || '见 SOURCE-OF-TRUTH.md#2026-12-30 定稿口径裁决')} |`);
lines.push('');
fs.writeFileSync(OUT, lines.join('\n'));
console.log(JSON.stringify({ out: OUT, total, retired: retired.length, modules: Object.keys(byMod).length }, null, 1));
