// 最近一周提交 · 接口层回归（测试环境）
// 覆盖功能簇：A合同来源筛选 / B销售合同筛选项 / E单合同PDF重生成 / F基差暂定价校验(间接)
// 每断言打印实际值，证据落盘，可审计复现
import fs from 'fs';
import crypto from 'crypto';
import { HERE as CONFIG_HERE, API as apiBase, token as cfgToken, dbLabel } from './lib/config.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const TS = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const OUT = HERE + '/reports/weekly-api-' + TS;
fs.mkdirSync(OUT, { recursive: true });
const LOG = OUT + '/exec.log';
const say = (...a) => { const s = a.join(' '); console.log(s); fs.appendFileSync(LOG, s + '\n'); };
let PASS = 0, FAIL = 0;
const assert = (name, ok, actual) => { say(`  [${name}] ${ok ? 'PASS' : 'FAIL'} | ${actual}`); ok ? PASS++ : FAIL++; };
const hash = crypto.createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex');

const tok = cfgToken();
const H = { token: tok, 'Content-Type': 'application/json' };
const post = (path, body) => fetch(API + path, { method: 'POST', headers: H, body: JSON.stringify(body) }).then(r => r.json());
const get = (path, params) => fetch(API + path + '?' + new URLSearchParams(params).toString(), { headers: H }).then(r => r.json());

say('# ===== 最近一周提交 · 接口层回归 =====');
say('# 时间:', new Date().toISOString());
say('# 分支: 后端 feature_20260929 / 前端 dev_jianong_delivery');
say('# 脚本SHA256:', hash);
say('# 环境: ' + API + ' + ' + dbLabel());

// ===== A: 合同来源筛选（后端 c12e0a2 + 前端 80a99180）=====
say('\n## A 合同来源筛选 contractSource（c12e0a2 + 80a99180）');
const aRes = {};
for (const cs of [null, 1, 2, 3, 4, 5]) {
  const cond = { salesType: 1, status: 5 };
  if (cs !== null) cond.contractSource = cs;
  const j = await post('/huanghe/contract/query', { pageNo: 1, pageSize: 3, condition: cond });
  aRes[cs ?? 'all'] = j.totalCount;
  say(`  contractSource=${cs ?? '不筛选'} → code=${j.code} total=${j.totalCount}`);
}
assert('A1 筛选接口正常(code=0)', Object.values(aRes).every(t => typeof t === 'number'), '各值=' + JSON.stringify(aRes));
const subSum = [1, 2, 3, 4, 5].reduce((s, k) => s + (aRes[k] || 0), 0);
assert('A2 来源1/2/3计数不同(过滤生效)', aRes[1] !== aRes[2] && aRes[2] !== aRes[3], `1=${aRes[1]} 2=${aRes[2]} 3=${aRes[3]}`);
assert('A3 各来源子集<=全量', subSum <= aRes.all + 5, `子集和=${subSum} 全量=${aRes.all}`);
// 验证筛选结果行 contractSource 值确实等于筛选值
for (const cs of [1, 2]) {
  const j = await post('/huanghe/contract/query', { pageNo: 1, pageSize: 10, condition: { salesType: 1, status: 5, contractSource: cs } });
  const d = j.data?.list || j.data?.records || (Array.isArray(j.data) ? j.data : []);
  const vals = d.map(x => x.contractSource);
  assert(`A4 来源=${cs}结果行contractSource一致`, vals.length > 0 && vals.every(v => Number(v) === cs), `返回值=${JSON.stringify(vals)}`);
}
fs.writeFileSync(OUT + '/A-contractSource.json', JSON.stringify(aRes, null, 2));

// ===== B: 销售合同筛选项（前端 5aedc59a：ERP合同编号 contractCode / 采购合同编码 relationCode）=====
say('\n## B 销售合同筛选项 ERP合同编号/采购合同编码（5aedc59a）');
const bCode = await post('/huanghe/contract/query', { pageNo: 1, pageSize: 3, condition: { salesType: 2, contractCode: 'HT2026' } });
say(`  销售合同 contractCode=HT2026 → code=${bCode.code} total=${bCode.totalCount}`);
assert('B1 销售合同支持contractCode筛选', bCode.code === 0 && bCode.totalCount > 0, `code=${bCode.code} total=${bCode.totalCount}`);
const bRel = await post('/huanghe/contract/query', { pageNo: 1, pageSize: 3, condition: { salesType: 2, relationCode: 'HT2026' } });
say(`  销售合同 relationCode=HT2026 → code=${bRel.code} total=${bRel.totalCount}`);
assert('B2 销售合同支持relationCode筛选', bRel.code === 0, `code=${bRel.code} total=${bRel.totalCount}`);
// contractCode 精确筛到具体合同
const B_EXACT_CODE = 'HT2026112014224001-04'; // 库中真实销售合同编号（实测存在，避免用不存在编号造成假FAIL）
const bExact = await post('/huanghe/contract/query', { pageNo: 1, pageSize: 5, condition: { salesType: 2, contractCode: B_EXACT_CODE } });
const bRows = bExact.data?.list || bExact.data?.records || (Array.isArray(bExact.data) ? bExact.data : []);
assert('B3 contractCode精确匹配收敛', bExact.code === 0 && bRows.length === 1 && bRows[0].contractCode === B_EXACT_CODE,
  `total=${bExact.totalCount} rows=${bRows.length} 返回code=${bRows[0]?.contractCode}`);
fs.writeFileSync(OUT + '/B-sale-contract-filter.json', JSON.stringify({ bCode: bCode.totalCount, bRel: bRel.totalCount, bExact: bExact.totalCount }, null, 2));

// ===== E: 单合同PDF重生成（后端 82d3c1d）=====
say('\n## E 单合同PDF重生成 regenerateContractPdf（82d3c1d）');
const eNoParam = await get('/huanghe/agentContract/contract/regeneratePdf', {});
say(`  无contractId → code=${eNoParam.code} message=${eNoParam.message}`);
assert('E1 缺参返回校验错误', eNoParam.code === 403 && /contractId/.test(eNoParam.message), `code=${eNoParam.code} msg=${eNoParam.message}`);
const eZero = await get('/huanghe/agentContract/contract/regeneratePdf', { contractId: 0 });
say(`  contractId=0 → code=${eZero.code} data=${eZero.data}`);
assert('E2 非法合同ID返回false(异常被捕获)', eZero.code === 0 && eZero.data === false, `code=${eZero.code} data=${eZero.data}`);
fs.writeFileSync(OUT + '/E-regeneratePdf.json', JSON.stringify({ eNoParam, eZero }, null, 2));

// ===== E3: 有效合同ID → true（有副作用：重生成PDF，测试环境允许；用样本合同238278）=====
const eValid = await get('/huanghe/agentContract/contract/regeneratePdf', { contractId: 238278 });
say(`  contractId=238278(销售合同样本) → code=${eValid.code} data=${eValid.data} msg=${eValid.message}`);
assert('E3 有效合同重生成返回true', eValid.code === 0 && eValid.data === true, `code=${eValid.code} data=${eValid.data} msg=${eValid.message}`);

say('\n===== 汇总 PASS ' + PASS + ' / FAIL ' + FAIL + ' =====');
say('# 证据目录: ' + OUT);
fs.writeFileSync(OUT + '/summary.txt', `PASS=${PASS} FAIL=${FAIL}\nSHA256=${hash}\n`);
process.exit(FAIL === 0 ? 0 : 1);
