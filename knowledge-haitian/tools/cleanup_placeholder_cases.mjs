// P0-1 整改第一步：清理 138 条空壳占位用例
// 判据（外部评审 20261230 + 本库复核）：oracle 标注「场景覆盖差异扫描补充草案」的 YAML 中，
// 断言/步骤全部为修订日志、已关闭说明、口径备注等不可判定内容 → status: retired（不物理删除，保留追溯）；
// 存在真实场景意图的条目保持 draft 待重写（挂 pending_ref 指向评审处置清单）。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const REVIEW_REF = 'reports/评审输入/海天恒创CTRM一期_核心用例集评审报告_20261230.md P0-1';
const LOG_RE = /已关闭|已移除|作废|已改|不再挂起|已核对|此前.*作废|表述作废|明确[“"]|第\s*\d+\s*条（?2026-12|2026-12-\d+\s*(产品确认|用户|明确|裁决)|仅 V4 转录|待核对|同步.*口径|口径.*同步/;

const files = fs.readdirSync(path.join(ROOT, 'cases/formal')).filter(f => f.endsWith('.yaml'));
let retired = 0, kept = 0;
const retiredList = [], keptList = [];
for (const f of files) {
  const p = path.join(ROOT, 'cases/formal', f);
  const t = fs.readFileSync(p, 'utf8');
  if (!t.includes('场景覆盖差异扫描补充草案')) continue;
  if (/^status:\s*retired/m.test(t)) continue; // 幂等：已 retired 不再处理
  const id = f.replace(/\.yaml$/, '');
  const title = (t.match(/^title:\s*"((?:[^"\\]|\\.)*)"/m) || [])[1] || '';
  const exprs = [...t.matchAll(/expr:\s*"((?:[^"\\]|\\.)*)"/g)].map(m => m[1]);
  const actions = [...t.matchAll(/action:\s*"((?:[^"\\]|\\.)*)"/g)].map(m => m[1]);
  const texts = [...exprs, ...actions];
  if (!texts.length) continue;
  const logHits = texts.filter(s => LOG_RE.test(s)).length;
  const logRatio = logHits / texts.length;
  // retired 判定：
  //  a) 断言/步骤 ≥60% 为修订日志/口径备注（不可判定）；
  //  b) 标题本身就是"已关闭/已核对/已移除"类元信息（评审点名 TC-DH-047 类）；
  //  c) 任一断言把"已关闭/不再阻塞"说明当终态断言（评审点名 TC-CT-093 类）。
  const titleMeta = /已核对关闭|已关闭|已移除|不再阻塞|表述作废/.test(title);
  const closedAsAssertion = exprs.some(s => /已关闭（|不再阻塞|按真源原文保留，不再挂起|表述作废/.test(s));
  if (logRatio >= 0.6 || titleMeta || closedAsAssertion) {
    let out = t;
    if (/^status:\s*.*$/m.test(out)) out = out.replace(/^status:\s*.*$/m, 'status: retired');
    else out = out.replace(/^(id: .*)$/m, `$1\nstatus: retired`);
    out = out.replace(/^(pending: .*)$/m, `retired_reason: "空壳占位：断言/步骤为修订日志或已关闭说明，不可判定（外部评审 P0-1）"\nretired_ref: "${REVIEW_REF}"\n$1`)
      .replace(/^(pending_ref: .*)$/m, `pending_ref: ''`)
      .replace(/^pending: false/m, 'pending: false');
    if (!/retired_reason:/.test(out)) {
      out = out.replace(/^(owner: .*)$/m, `retired_reason: "空壳占位：断言/步骤为修订日志或已关闭说明，不可判定（外部评审 P0-1）"\nretired_ref: "${REVIEW_REF}"\n$1`);
    }
    fs.writeFileSync(p, out, 'utf8');
    retired++; retiredList.push(id);
  } else {
    kept++; keptList.push(id);
  }
}
fs.writeFileSync(path.join(ROOT, 'evidence/audits/ui/UI-PLACEHOLDER-CLEANUP-20261230.json'),
  JSON.stringify({ at: new Date().toISOString(), total138: retired + kept, retired, kept, retiredList, keptList, reviewRef: REVIEW_REF }, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ 占位总数: retired + kept, retired, 待重写保留: kept, retiredList: retiredList.slice(0, 20), keptList }, null, 2).slice(0, 2000));
