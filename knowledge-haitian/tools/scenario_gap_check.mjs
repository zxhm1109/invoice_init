// 模块方案 §3 场景 ↔ formal 用例 覆盖差异工具
// 输出：每模块场景清单、已覆盖/未覆盖判定、未覆盖场景总计
import fs from 'node:fs';
import path from 'node:path';

const KB = 'qa/knowledge-haitian';
const PLAN_DIR = path.join(KB, 'reports/模块方案');
const FORMAL = path.join(KB, 'cases/formal');

// 模块方案文件 → 用例模块码
const MOD_MAP = [
  ['合同管理', 'CT'], ['期现管理', 'FP'], ['提货管理', 'DH'], ['物流管理', 'WL'], ['库存管理', 'ST'],
  ['账单与资金财务', 'BL'], ['发票管理', 'IN'], ['客商与账户体系', 'CU'], ['基础主数据与市场价格', 'MD'],
  ['组织权限与OA平台', 'SY'], ['存量功能回归', 'RG'],
];

// 停用词：表头/说明性短语
const STOP = /关注点|场景|用例|备注|二选一|实测登记|待定|按原口径|不设计断言|暂缓|简化命名|第 \d+ 条|裁决|口径按/;

function scenariosOf(file) {
  const t = fs.readFileSync(file, 'utf8');
  const i3 = t.indexOf('## 3');
  const sec = t.slice(i3 < 0 ? 0 : i3);
  const rows = [];
  for (const line of sec.split('\n')) {
    if (!/^\|/.test(line)) continue;
    if (/^\|\s*[-:]/.test(line)) continue;
    const cells = line.split('|').map(c => c.trim()).filter(Boolean);
    if (!cells.length) continue;
    const name = cells[0];
    if (/^~~.+~~$/.test(name.trim())) continue;
    if (!name || /^(场景|关注点|用例|编号|序号)$/.test(name)) continue;
    if (STOP.test(name) && !/\w{2,}/.test(name)) continue;
    const detail = cells.slice(1).join('；');
    rows.push({ name, detail: detail.slice(0, 200) });
  }
  return rows;
}

// 归一化：去除全部空白与标点
const norm = x => String(x).replace(/[\s\p{P}\p{S}]+/gu, '');

// formal 用例文本（标题+步骤+断言）
const corpus = {};
for (const f of fs.readdirSync(FORMAL).filter(x => x.endsWith('.yaml'))) {
  const t = fs.readFileSync(path.join(FORMAL, f), 'utf8');
  const id = (t.match(/^id:\s*(\S+)/m) || [])[1] || f;
  const title = (t.match(/^title:\s*(.+)/m) || [])[1] || '';
  corpus[id] = { raw: t, titleN: norm(title) };
}
// 名称核心与既有用例标题的二元组覆盖率（与 gen_scenario_supplement 同款算法，保证口径一致）
const MOD_NAMES = ['合同', '期现', '提货', '物流', '库存', '账单', '发票', '客商', '主数据', '权限', '回归'];
const bigrams = s => { const g = new Set(); for (let i = 0; i + 1 < s.length; i++) g.add(s.slice(i, i + 2)); return g; };
const covRatio = (core, title) => {
  if (core.length < 6) return 0;
  const A = bigrams(core);
  if (!A.size) return 0;
  let n = 0;
  for (const x of A) if (title.includes(x)) n++;
  return n / A.size;
};
const search = (q, name = '') => {
  const key = norm(q);
  if (key.length < 5) return true; // 太短不判未覆盖
  const core = norm(name).replace(new RegExp('^(' + MOD_NAMES.join('|') + ')'), '');
  const vals = Object.values(corpus);
  if (core.length >= 6 && vals.some(c => covRatio(core, c.titleN) >= 0.55)) return true;
  const key10 = key.slice(0, 10);
  return vals.some(c => c.raw && norm(c.raw).includes(key10));
};

const report = [];
let totalScen = 0, totalCov = 0;
for (const [kw, mod] of MOD_MAP) {
  const file = fs.readdirSync(PLAN_DIR).find(x => x.includes(kw));
  if (!file) continue;
  const scens = scenariosOf(path.join(PLAN_DIR, file));
  const uncovered = [];
  for (const s of scens) {
    const covered = search(s.name, s.name) || search(s.detail);
    totalScen++;
    if (covered) totalCov++; else uncovered.push(s);
  }
  report.push({ module: mod, planFile: file, scenarios: scens.length, uncovered });
  console.log(mod.padEnd(3), '场景', String(scens.length).padStart(3), '未覆盖', String(uncovered.length).padStart(3), uncovered.slice(0, 3).map(u => u.name.slice(0, 20)).join(' | '));
}
console.log('总计 场景', totalScen, '已映射', totalCov, '未覆盖', totalScen - totalCov);
fs.writeFileSync('.tmp_out/scenario_gap.json', JSON.stringify(report, null, 1));
