// ============================================================================
// ERP 造提货单池（销售合同 → 生效 → 提货单 × N → 同步 CTRM → DB 断言）
//
// 背景：核心回归 A/B 链必须拿一张"干净的真实提货单"跑 匹配→确认→结算，
//       每轮固定消耗 2 张（A 链 1 + B 链 1）。本脚本负责把池子补回来。
//
// 链路（全部真实调用，非改库）：
//   1) 选商品：CTRM 提货明细里最高频商品（= 回归实际会匹配的商品），
//      到 ERP 按同名查同一商品；查不到直接失败（采销必须同商品，否则匹配必炸）
//   2) addSellContract          建销售合同（delivery_num=0，草拟 status=1）
//   3) contractStatusNextStep   提交审核：草拟1 → 待审核2（这一步稳定可用）
//   4) contractAuditConfirmOrReject  审批：待审核2 → 执行中4
//      · 走 erpwx 审批入口 http://<host>/erpwx/contract/risk/list/1（1 采购 / 4 销售），
//        桌面端 contractStatusNextStep 从 2→4 会被节流成「系统繁忙 / 禁止重复提交」，必须走这里
//      · --no-approve 可关掉自动审批；审批仍失败 → 合同停在待审核，按 --mode 决定硬失败或回退
//   5) 校验合同进入「可提货」列表（leftNum 足够）
//   6) addDeliveryOrderBySystem 建提货单（一张合同可建 N 张，各占一辆车）
//   7) deliveryOrderNextStep    带 syncToCtrm:true 推送到 CTRM
//   8) CTRM DB 断言：delivery_no / status=3 / is_matched=2 / sales_type=1 / 数量 / 商品一致
//
// 模式（--mode）：
//   auto（默认）    先建新合同；审批不到执行中就回退用现成可提货合同建单
//   contract       只用新合同，审批失败即 FAIL（严格验证「新建→提交→审批→生效」链路）
//   existing       不建合同，直接从现成可提货合同建单（快速补池）
//
// 用法（统一入口）：
//   bash tools/ft tools/qa.mjs seed                          # 补池（auto，默认补到 ≥3 张）
//   bash tools/ft tools/qa.mjs seed --mode=contract          # 严格走新建→提交→审批→生效
//   bash tools/ft tools/qa.mjs seed --add=3                  # 再补 3 张
//   bash tools/ft tools/qa.mjs seed --contracts=1 --per-contract=3 --num=5
//   bash tools/ft tools/qa.mjs seed --goods="张家港,喜盈盈,45%,片65kg" --price=2500
//   bash tools/ft tools/qa.mjs seed --resume=<合同号>         # 指定合同续跑建单
//   bash tools/ft tools/qa.mjs seed --dry-run                # 只体检不造数
// 参数：--mode / --contracts / --per-contract / --num / --goods / --price / --customer
//       --add / --resume / --no-approve / --dry-run / --out / --step-wait / --step-retry
// ============================================================================
import { erpApi } from './erp_api.mjs';
import { dbOptions, dbLabel, erpUrl, erpApiBase, erpMallApiBase, erpApprovalApiBase, erpApprovalWeb, data, profileName } from '../lib/config.mjs';
import mysql from 'mysql2/promise';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const argv = process.argv.slice(2);
const has = (k) => argv.includes(k);
const arg = (k, d) => { const p = argv.find(x => x.startsWith('--' + k + '=')); return p ? p.slice(k.length + 3) : d; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const MODE = arg('mode', 'auto');
const CONTRACTS = Number(arg('contracts', 1));
const PER_CONTRACT = Number(arg('per-contract', 0));       // 0 = 按需计算
const NUMS = String(arg('num', '5')).split(',').map(Number).filter(n => n > 0);
const PRICE = String(arg('price', '2500'));
const WANT_GOODS = arg('goods', '');
const WANT_CUSTOMER = arg('customer', '');
const ADD = Number(arg('add', 0));
const RESUME = arg('resume', '');   // 人工审核通过后，用指定合同续跑建单
const NO_APPROVE = has('--no-approve');   // 关掉脚本自动审核（默认 2→4 走 erpwx 审批接口）
const DRY = has('--dry-run');
const POOL_TARGET = Number(data().deliveryPoolMin || 3);
const STEP_WAIT = Number(arg('step-wait', MODE === 'auto' ? 3000 : 10000));
const STEP_RETRY = Number(arg('step-retry', MODE === 'auto' ? 3 : 6));

const now = new Date(), p2 = n => String(n).padStart(2, '0');
const DATE_DIR = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
const HHMMSS = `${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
const RUN_ID = `erp-seed-${DATE_DIR.replace(/-/g, '')}-${HHMMSS}-${process.pid}`;
const OUT = path.resolve(arg('out', `reports/erp-seed/${DATE_DIR}/${HHMMSS}`));
fs.mkdirSync(OUT, { recursive: true });

const assertions = [];
const created = { contracts: [], deliveries: [], ctrm_deliveries: [] };
const logLines = [];
const log = (m) => { const s = String(m); console.log(s); logLines.push(s); fs.writeFileSync(path.join(OUT, 'exec.log'), logLines.join('\n')); };
const dump = (name, obj) => fs.writeFileSync(path.join(OUT, name + '.json'), JSON.stringify(obj, null, 2));
const assert = (name, pass, actual, expect) => {
  assertions.push({ name, pass: !!pass, actual, expect });
  log(`  ${pass ? '✓' : '✗'} ${name}：actual=${JSON.stringify(actual)} / expect=${JSON.stringify(expect)}`);
  return !!pass;
};
const day = (offset = 0) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const nowStr = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };

// ---- ERP 调用（带 30s 超时，避免网关卡住整轮） ----
const MALL = erpMallApiBase();   // api/goods、customer/* 走商城网关；home/* 走业务网关
const erp = async (p, d = {}, opt = {}) => {
  const t0 = Date.now();
  try {
    const r = await Promise.race([
      erpApi({ path: p, data: d, base: opt.base, method: opt.method || 'post' }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout 30s')), 30000)),
    ]);
    return { ...r, ms: Date.now() - t0 };
  } catch (e) {
    return { status: -1, code: -1, message: 'ERP 调用异常：' + e.message, ms: Date.now() - t0 };
  }
};

const db = await mysql.createConnection(dbOptions());
const q = async (s, p) => (await db.query(s, p))[0];

// 池口径（与 env_check / 回归 pickDelivery 完全一致）
const poolSql = `SELECT COUNT(*) n FROM dbt_contract_delivery d
  WHERE d.delivery_status=3 AND d.is_matched=2 AND d.is_deleted=0 AND d.sales_type=?
    AND d.delivery_num BETWEEN 1 AND 100
    AND NOT EXISTS (SELECT 1 FROM dbt_contract_delivery_detail dd WHERE dd.contract_delivery_id=d.id)
    AND NOT EXISTS (SELECT 1 FROM dbt_contract_delivery x JOIN dbt_contract_delivery_detail xd ON xd.contract_delivery_id=x.id WHERE x.delivery_no=d.delivery_no)
    AND NOT EXISTS (SELECT 1 FROM dbp_pay_order po WHERE po.delivery_no=d.delivery_no)
    AND d.relation_id IS NULL`;
const poolCount = async () => Number((await q(poolSql, [data().salesType]))[0].n);

// ---- ERP 审批网关（erpwx 移动端）：待审核 status=2 → 执行中 status=4 ----
// 桌面端 contractStatusNextStep 从 2→4 被环境节流（「系统繁忙 / 禁止重复提交」），
// 审批必须走 erpwx：/erpwx/contract/risk/list/1（1 采购 4 销售）背后的两个接口。
const APPROVAL = erpApprovalApiBase();

/** 查合同状态（按合同号或 id） */
const contractStatus = async (code, id) => {
  const s = await erp('home/contract/api/searchSellContract', { page: 1, page_size: 10, account_business_id: 1, where: code ? { contract_code: code } : { id } });
  const list = s.data?.all_sell_contract?.data || [];
  const h = code
    ? list.find(x => x.contract_code === code)
    : (list.find(x => Number(x.id) === Number(id)) || list[0]);
  return { id: h?.id, code: h?.contract_code, st: Number(h?.contract_status), rd: String(h?.review_details || '').slice(0, 120) };
};

/** 审批通过（result=succeed），轮询确认 status=4 */
const approveContract = async (contractId, code, steps) => {
  if (NO_APPROVE) { log('  ! --no-approve：跳过自动审批（合同会停在待审核）'); return { st: 2, skipped: true }; }
  const payload = { contractId, result: 'succeed', remark: '审核成功' };
  let r = { code: -1, message: '' };
  for (let i = 0; i < 3; i++) {
    r = await erp('home/contract/api/contractAuditConfirmOrReject', payload, { base: APPROVAL });
    log(`  审批第${i + 1}次（${erpApprovalWeb()}/contract/risk/list/4）→ code=${r.code} msg=${String(r.message || '').slice(0, 40)}`);
    if (r.code === 0) break;
    await sleep(2000);
  }
  steps && steps.push({ step: 'approve', code: r.code, msg: String(r.message || '').slice(0, 60) });
  let cur = { st: 0 };
  for (let i = 0; i < 6; i++) {
    cur = await contractStatus(code, contractId);
    if (cur.st === 4) break;
    await sleep(1500);
  }
  return { st: cur.st, code: r.code, msg: r.message };
};

log('# ===== ERP 造提货单池 =====');
log(`# run_id: ${RUN_ID}  档位: ${profileName()}  mode=${MODE}`);
log(`# ERP: ${erpUrl()}  业务网关: ${erpApiBase()}  商城网关: ${erpMallApiBase()}`);
log(`# 审批入口: ${erpApprovalWeb()}/contract/risk/list/<1=采购|4=销售>  审批网关: ${APPROVAL}`);
log(`# CTRM DB: ${dbLabel()}  参数: contracts=${CONTRACTS} perContract=${PER_CONTRACT || 'auto'} num=${NUMS.join('/')} goods=${WANT_GOODS || 'auto'}`);

const poolBefore = await poolCount();
const need = RESUME ? 1 : (ADD > 0 ? ADD : Math.max(0, POOL_TARGET - poolBefore));
log(`# 当前池：${poolBefore} 张（目标 ≥${POOL_TARGET}，本轮计划补 ${need || 0} 张）`);

// ---- 1. 选商品：CTRM 实际会匹配的商品 → ERP 同商品 ----
const gm = await q(`SELECT d.goods_id, d.goods_name, COUNT(*) n FROM dbt_contract_delivery_detail d
  WHERE d.is_deleted=0 AND d.sales_type=? GROUP BY d.goods_id, d.goods_name ORDER BY n DESC LIMIT 10`, [data().salesType]);
if (!gm.length) { log('FATAL: CTRM 提货明细为空，无法确定基准商品'); process.exit(2); }
log('\n## CTRM 提货明细商品分布（前 5）');
for (const r of gm.slice(0, 5)) log(`   goods_id=${r.goods_id} ${r.goods_name}  ${r.n} 张`);
const baseGood = WANT_GOODS ? (gm.find(r => r.goods_name === WANT_GOODS) || { goods_id: null, goods_name: WANT_GOODS }) : gm[0];
log(`# 基准商品：${baseGood.goods_name}（CTRM ${baseGood.goods_id || '未知'}）`);

const gq = await erp('api/goods/base/queryGoods', { pageNum: 1, pageSize: 30, condition: { name: baseGood.goods_name } }, { base: MALL });
const erpGood = (gq.data || []).find(x => x.name === baseGood.goods_name);
if (!assert('ERP 存在同名商品（采销同商品）', !!erpGood, erpGood ? `id=${erpGood.id}` : `查询 ${(gq.data || []).length} 条无同名；code=${gq.code}`, baseGood.goods_name)) {
  const all = await erp('api/goods/base/queryGoods', { pageNum: 1, pageSize: 100, condition: {} }, { base: MALL });
  log('  ERP 现有商品候选：' + JSON.stringify((all.data || []).slice(0, 12).map(x => x.name)));
  dump('erp-goods-query', gq);
  await db.end();
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ run_id: RUN_ID, ok: false, stage: 'pick-goods', assertions }, null, 2));
  process.exit(3);
}
dump('goods.json', { ctrm: baseGood, erp: erpGood });
const erpGoodId = Number(erpGood.id);

if (DRY) {
  log('\n# --dry-run 结束：商品可用，未创建任何数据');
  await db.end();
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ run_id: RUN_ID, ok: true, dry_run: true, pool_before: poolBefore, goods: { ctrm: baseGood, erp: erpGood }, assertions }, null, 2));
  process.exit(0);
}

// ---- 2. 客户 ----
const cq = await erp('customer/searchCustomerCompatibleWithPHP', { page: 1, page_size: 20, account_business_id: 1, where: { status: '0', identity_type: '1' } }, { base: MALL });
let cust = (cq.data || [])[0];
if (WANT_CUSTOMER) cust = (cq.data || []).find(c => c.name === WANT_CUSTOMER) || cust;
if (!assert('ERP 可用客户', !!cust, cust ? `${cust.name}(id=${cust.id})` : `code=${cq.code}`, '有可用客户')) {
  dump('customer-query', cq); await db.end(); process.exit(3);
}
dump('customer.json', cust);

// 每张合同承载 per_contract 张提货单，合同量必须够
const perContract = PER_CONTRACT > 0 ? PER_CONTRACT : Math.max(1, Math.ceil((need || 1) / CONTRACTS));
const plan = [];
for (let i = 0; i < CONTRACTS; i++) {
  const nums = Array.from({ length: perContract }, (_, k) => NUMS[k % NUMS.length]);
  plan.push({ nums, total: nums.reduce((a, b) => a + b, 0) });
}
// 按需收缩：只造 need 张就够
let budget = need;   // need=0（池已够）→ 不造；--add=N 造 N 张；resume 造 1 张
for (const p of plan) {
  if (budget <= 0) { p.nums = []; p.total = 0; continue; }
  p.nums = p.nums.slice(0, budget); budget -= p.nums.length;
  p.total = p.nums.reduce((a, b) => a + b, 0);
}
log(`\n## 造数计划：${plan.filter(p => p.nums.length).length} 张销售合同，共 ${plan.reduce((s, p) => s + p.nums.length, 0)} 张提货单`);
plan.forEach((p, i) => p.nums.length && log(`   合同${i + 1}: 总量 ${p.total} 吨 → 提货单 ${p.nums.join(' + ')} 吨`));

// ---- 建提货单 + 同步（新合同与兜底合同共用） ----
const buildDeliveries = async (contractId, nums, tag) => {
  let okCount = 0;
  const usedPlates = new Set();
  for (let di = 0; di < nums.length; di++) {
    const dn = nums[di];
    const dr = await erp('home/delivery/api/searchDriver', { page: 1, page_size: 30, account_business_id: 1, where: {} });
    let pick = null;
    for (const d of dr.data?.all_driver?.data || []) {
      const link = (d.driver_car || []).find(x => x.car && Number(x.car.car_load) >= dn && !usedPlates.has(x.car.plate_numbers));
      if (!link) continue;
      const used = await erp('home/delivery/api/isPlateNumberUsed?plateNumber=' + encodeURIComponent(link.car.plate_numbers), {}, { method: 'get' });
      if (used.code === 0 && used.data !== true) { pick = { d, link }; break; }
    }
    if (!assert(`${tag} 提货单${di + 1} 可用车辆(载重≥${dn})`, !!pick, pick ? pick.link.car.plate_numbers + ' 载重' + pick.link.car.car_load : '无可用车辆', '有车')) break;
    usedPlates.add(pick.link.car.plate_numbers);

    const listBefore = await erp('home/delivery/api/searchDeliveryOrder', { page: 1, page_size: 5, where: {}, type: '2', is_export: 0 });
    const maxIdBefore = Math.max(...(listBefore.data?.all_driver_order_list?.data || []).map(x => Number(x.id)), 0);

    const createPayload = {
      deliveryType: 2, accountBusinessId: 1, deliveryTime: nowStr(),
      contractInfoList: [{ contractId, deliveryNum: dn, customerId: cust.id, depositAmount: 0 }],
      carInfoList: [{ driverId: pick.d.id, carId: pick.link.car_id, deliveryNum: dn, carpool: 0, isDriverArrange: 0, appointmentTime: '', appointmentEndTime: '' }],
    };
    const dc = await erp('home/delivery/api/addDeliveryOrderBySystem', createPayload);
    dump(`${tag}-delivery-${di + 1}-create`, { request: createPayload, response: dc });
    if (!assert(`${tag} 提货单${di + 1} 创建成功(${dn}吨)`, dc.code === 0, { code: dc.code, msg: String(dc.message || '').slice(0, 80) }, 'code=0')) continue;

    const listAfter = await erp('home/delivery/api/searchDeliveryOrder', { page: 1, page_size: 10, where: {}, type: '2', is_export: 0 });
    const fresh = (listAfter.data?.all_driver_order_list?.data || []).find(x => Number(x.id) > maxIdBefore);
    if (!assert(`${tag} 提货单${di + 1} ERP 落库可查`, !!fresh, fresh ? `id=${fresh.id} ${fresh.delivery_code}` : `maxIdBefore=${maxIdBefore}`, '新单存在')) continue;
    created.deliveries.push({ contract_id: contractId, erp_id: fresh.id, erp_code: fresh.delivery_code, num: dn });

    const step = await erp('home/delivery/api/deliveryOrderNextStep', {
      deliveryOrderId: fresh.id, remark: `QA-CORE-ERP-SYNC-${RUN_ID}`, syncToCtrm: true, isSyn: 1,
    });
    dump(`${tag}-delivery-${di + 1}-sync`, step);
    if (!assert(`${tag} 提货单${di + 1} 推送 CTRM 成功`, step.code === 0, { code: step.code, msg: String(step.message || '').slice(0, 80) }, 'code=0')) continue;

    const rows = await q(`SELECT id,delivery_no,contract_code,sales_type,source,delivery_status,is_matched,delivery_num,goods_name
      FROM dbt_contract_delivery WHERE delivery_no=? ORDER BY id DESC LIMIT 1`, [String(fresh.id)]);
    const row = rows[0];
    dump(`ctrm-${tag}-${di + 1}`, row || null);
    if (!assert(`${tag} 提货单${di + 1} CTRM 已收到`, !!row, row ? `id=${row.id}` : '无记录', `delivery_no=${fresh.id}`)) continue;
    created.ctrm_deliveries.push({ id: row.id, delivery_no: row.delivery_no, num: Number(row.delivery_num), contract_code: row.contract_code });
    assert(`  CTRM 数量=${dn}`, Number(row.delivery_num) === dn, row.delivery_num, dn);
    assert(`  CTRM 采购方向 sales_type=1`, Number(row.sales_type) === 1, row.sales_type, 1);
    assert(`  CTRM 来源=下游推送 source=1`, String(row.source) === '1', row.source, '1');
    assert(`  CTRM 待提货 delivery_status=3`, Number(row.delivery_status) === 3, row.delivery_status, 3);
    assert(`  CTRM 未匹配 is_matched=2`, Number(row.is_matched) === 2, row.is_matched, 2);
    // 采销同商品：CTRM 落库商品必须就是基准商品
    // 采销同商品：CTRM 落库商品名必须就是基准商品（ERP/CTRM 主数据同源，id 也一致）
    assert(`  CTRM 商品一致（采销同商品）`, String(row.goods_name || '') === baseGood.goods_name,
      row.goods_name, baseGood.goods_name);
    okCount++;
  }
  return okCount;
};

// ---- 兜底：现成「可提货」合同（商品必须与基准一致）----
// 现成可提货合同候选：同商品 + 余量够 + 未被本轮用过；按余量降序
// 注意：一张合同同步过一次后会产生「未核销账单」，再次同步会报「有未核销的账单」，
//       所以候选要逐个试，失败的换下一张（buildDeliveries 返回成功张数）。
const findExistingContracts = async (needNum) => {
  const r = await erp('home/contract/api/searchSellContractByDelivery', {
    page: 1, pageSize: 100, accountBusinessId: 1, customerName: '', contractCode: '', goodName: baseGood.goods_name, isFrozen: 0,
  });
  const locked = new Set(created.contracts.map(c => c.code));
  const list = (r.data || [])
    .filter(x => x.goodName === baseGood.goods_name && Number(x.leftNum) >= needNum && !locked.has(x.contractCode))
    .sort((a, b) => Number(b.leftNum) - Number(a.leftNum));
  return list;
};

// ---- 3. 建合同 ----
const goodsAttrs = JSON.parse(erpGood.goodsAttrs || '[]');
const protein = (goodsAttrs.find(a => a.english_name === 'protein') || {}).default_value || '';

let autoReuse = false;
if (MODE === 'auto' && !RESUME && plan.some(p => p.nums.length)) {
  const maxNeed = plan.reduce((m, p) => Math.max(m, p.total), 0);
  const probe = await findExistingContracts(maxNeed);
  autoReuse = probe.length > 0;
  log(autoReuse
    ? `# auto 模式：现有可提货合同可用（${probe.length} 张候选，首张 ${probe[0].contractCode} 余量 ${probe[0].leftNum}），本轮跳过建合同`
    : '# auto 模式：无同商品余量足够的现成合同 → 走「新建销售合同 → 生效」链路');
}

if (RESUME) {
  log(`\n## 续跑模式：合同 ${RESUME}（草拟则提交，待审核则审批，然后建单）`);
  const stat = async () => {
    const c = await contractStatus(RESUME, 0);
    return { id: c.id, st: c.st };
  };
  let cur = await stat();
  if (!assert(`续跑合同存在（${RESUME}）`, !!cur.id, cur, '存在')) {
    await db.end(); process.exit(3);
  }
  log(`  status=${cur.st}`);
  // ① 草拟1 → 待审核2
  for (let i = 0; i < STEP_RETRY && cur.st === 1; i++) {
    await sleep(STEP_WAIT);
    const r = await erp('home/contract/api/contractStatusNextStep', { contractId: cur.id, remark: '订单下一步' });
    cur = await stat();
    log(`  提交第${i + 1}次 → code=${r.code} msg=${String(r.message || '').slice(0, 30)} | status=${cur.st}`);
  }
  // ② 待审核2 → 执行中4（erpwx 审批）
  if (cur.st === 2) {
    const ap = await approveContract(cur.id, RESUME, []);
    cur.st = ap.st;
    log(`  审批后 status=${cur.st}`);
  }
  if (!assert(`续跑合同已生效(status=4)`, cur.st === 4, cur.st, 4)) {
    log(`  ! 合同仍是 status=${cur.st}：可先单独审批 bash tools/ft tools/qa.mjs approve --code=${RESUME}，再 --resume=${RESUME}`);
    await db.end();
    fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ run_id: RUN_ID, ok: false, resume: RESUME, status: cur.st, assertions }, null, 2));
    process.exit(1);
  }
  const rn = PER_CONTRACT > 0 ? Array.from({ length: PER_CONTRACT }, () => NUMS[0]) : [NUMS[0]];
  const dl = await erp('home/contract/api/searchSellContractByDelivery', { page: 1, pageSize: 50, accountBusinessId: 1, customerName: '', contractCode: RESUME, goodName: '', isFrozen: 0 });
  const inList = (dl.data || []).find(x => x.contractId === cur.id);
  assert(`续跑合同在可提货列表且余量 ≥${rn.reduce((a, b) => a + b, 0)}`, !!inList && Number(inList.leftNum) >= rn.reduce((a, b) => a + b, 0),
    inList ? { leftNum: inList.leftNum } : '未命中', `leftNum>=${rn.reduce((a, b) => a + b, 0)}`);
  created.contracts.push({ id: cur.id, code: RESUME, reused: true, state: 'EFFECTIVE', left_num: Number(inList?.leftNum) });
  await buildDeliveries(cur.id, rn, '续跑');
} else if (MODE === 'existing' || autoReuse) {
  log('\n## 模式 existing：跳过建合同，直接用现成可提货合同');
  const totalNums = plan.flatMap(p => p.nums);
  const groups = [];
  for (const p of plan) if (p.nums.length) groups.push(p);
  let gi = 0;
  for (const p of groups) {
    gi++;
    const cands = await findExistingContracts(p.total);
    if (!assert(`现成合同候选 ≥${p.total} 吨（商品 ${baseGood.goods_name}）`, cands.length > 0,
      cands.length ? `${cands.length} 张，首张 ${cands[0].contractCode} 余量 ${cands[0].leftNum}` : '无符合条件', '有候选')) continue;
    let done = 0;
    for (const c of cands.slice(0, 6)) {
      const n = await buildDeliveries(c.contractId, p.nums, `现成${gi}#${String(c.contractCode).slice(-4)}`);
      if (n > 0) {
        created.contracts.push({ id: c.contractId, code: c.contractCode, reused: true, left_num: Number(c.leftNum) });
        done = n; break;
      }
      log(`  ! 合同 ${c.contractCode} 不可用（未核销账单/车辆/接口限制），换下一张`);
    }
    if (!done) assert(`现成合同可用（余量/无未核销账单）`, false, `试了 ${Math.min(cands.length, 6)} 张均失败`, '有可用合同');
  }
} else {
  for (let ci = 0; ci < plan.length; ci++) {
    const p = plan[ci];
    if (!p.nums.length) continue;
    const ts = Date.now() + ci;
    const code = 'HTQA' + ts;
    const total = (Number(PRICE) * p.total).toFixed(2);
    const payload = {
      is_pay_before_delivery: 0, is_deliverytoprice: 0, type: '3', contract_category_id: 0, admin_id: 1, pid: 0,
      category_id: erpGood.categoryId, category_name: erpGood.categoryName,
      good_id: String(erpGood.id), good_name: erpGood.name, good_unit: '吨',
      goods_attrs: erpGood.goodsAttrs || '[]', egg_attr: protein,
      delivery_address: erpGood.addressDetails || '', address_details: cust.address_details || '',
      confirm_price_end_time: day(30) + ' 14:00:00', template_info: '', html: '',
      delivery_start_time: day(0), delivery_end_time: day(30), sign_time: day(0), sign_address: '上海浦东',
      cash_time: day(3), cash_money: (Number(total) * 0.1).toFixed(2),
      contract_remark: `QA-CORE-ERP-SEED-${RUN_ID}-${ci + 1}`, attr: {}, id_card: '',
      buyer_name: cust.contact_name || '', buyer_phone: cust.contact_phone || '', buyer_contract_name: cust.contact_name || '',
      customers_id: cust.id, customers_name: cust.name, account_business_id: 1,
      trade_buyer_id: cust.trade_buyer_id || 0, buyer_business_id: cust.trade_business_id || 0,
      dominant_contract: '', contract_code: code, rmb: '', contract_purchase_type: '2', earnest_type: '',
      good_price: PRICE, good_num: p.total, delivery_num: 0, remain_num: p.total,
      contract_total_price: Number(total), customer_payment_id: 0, money_account_id: 2196,
      deliveryType: 1, isOption: 0, ratioId: 5,
    };
    log(`\n## 合同${ci + 1}/${plan.length} 创建 ${code}（${p.total} 吨 × ${PRICE}）`);
    const cr = await erp('home/contract/api/addSellContract', payload);
    dump(`contract-${ci + 1}-create`, { request: payload, response: cr });
    if (!assert(`合同${ci + 1} 创建成功`, cr.code === 0 && cr.data?.id, { code: cr.code, msg: cr.message, id: cr.data?.id }, 'code=0 且有 id')) continue;
    const contractId = cr.data.id;
    const rec = { id: contractId, code, good_num: p.total, good_id: erpGoodId, state: 'CREATED' };
    created.contracts.push(rec);

    // ---- 推进状态：草拟1 --提交--> 待审核2 --审批--> 执行中4 ----
    const statOf = async () => await contractStatus(code, contractId);
    let st = (await statOf()).st;
    log(`  初始状态 status=${st}`);
    const steps = [];
    // ① 提交审核：1 → 2（桌面端 contractStatusNextStep，这一步稳定可用）
    for (let i = 0; i < STEP_RETRY && st === 1; i++) {
      await sleep(STEP_WAIT);
      const r = await erp('home/contract/api/contractStatusNextStep', { contractId, remark: '订单下一步' });
      const cur = await statOf();
      steps.push({ step: 'submit', try: i + 1, code: r.code, msg: String(r.message || '').slice(0, 60), status: cur.st, review: cur.rd });
      log(`  提交第${i + 1}次 → code=${r.code} msg=${String(r.message || '').slice(0, 30)} | status=${cur.st}`);
      st = cur.st;
    }
    // ② 审批：2 → 4（erpwx 审批接口；桌面端 2→4 被节流必失败）
    if (st === 2) {
      const ap = await approveContract(contractId, code, steps);
      st = ap.st;
      steps.push({ step: 'approve-result', status: st, code: ap.code, msg: String(ap.msg || '').slice(0, 60) });
      log(`  审批后 status=${st}`);
    }
    dump(`contract-${ci + 1}-steps`, steps);
    const effective = st === 4;
    rec.state = effective ? 'EFFECTIVE' : 'PENDING_AUDIT';
    assert(`合同${ci + 1} 生效到执行中(status=4)`, effective, st, 4);

    if (!effective) {
      // 提交/审批都没推进到 4：合同已在「待审核」页签，本条改用现成合同兜底
      log(`  ! 合同 ${code} 停在 status=${st}（审批未生效），已记录待审核；可单独重试 bash tools/ft tools/qa.mjs approve --code=${code}`);
      if (MODE === 'contract') continue;
      const cands = await findExistingContracts(p.total);
      if (!assert(`合同${ci + 1} 兜底：现成合同候选 ≥${p.total}`, cands.length > 0,
        cands.length ? `${cands.length} 张，首张 ${cands[0].contractCode}` : '无符合条件', '有候选')) continue;
      let done = 0;
      for (const c of cands.slice(0, 6)) {
        const n = await buildDeliveries(c.contractId, p.nums, `合同${ci + 1}兜底#${String(c.contractCode).slice(-4)}`);
        if (n > 0) {
          created.contracts.push({ id: c.contractId, code: c.contractCode, reused: true, left_num: Number(c.leftNum) });
          done = n; break;
        }
        log(`  ! 合同 ${c.contractCode} 不可用（未核销账单/车辆/接口限制），换下一张`);
      }
      if (!done) assert(`合同${ci + 1} 兜底可用合同`, false, `试了 ${Math.min(cands.length, 6)} 张均失败`, '有可用合同');
      continue;
    }

    // ---- 生效合同：确认进入可提货列表 ----
    const dl = await erp('home/contract/api/searchSellContractByDelivery', { page: 1, pageSize: 50, accountBusinessId: 1, customerName: '', contractCode: code, goodName: '', isFrozen: 0 });
    const inList = (dl.data || []).find(x => x.contractId === contractId);
    dump(`contract-${ci + 1}-deliverable`, dl);
    if (!assert(`合同${ci + 1} 进入可提货列表且余量 ≥${p.total}`, !!inList && Number(inList.leftNum) >= p.total,
      inList ? { leftNum: inList.leftNum, goodName: inList.goodName } : `未命中(${(dl.data || []).length}条)`, `leftNum>=${p.total}`)) continue;
    rec.left_num = Number(inList.leftNum);
    await buildDeliveries(contractId, p.nums, `合同${ci + 1}`);
  }
}

const poolAfter = await poolCount();
const delta = poolAfter - poolBefore;
log(`\n# 池变化：${poolBefore} → ${poolAfter}（+${delta}）`);

const pass = assertions.filter(a => a.pass).length, fail = assertions.length - pass;
const skipped = need === 0 && !RESUME && created.ctrm_deliveries.length === 0;   // 池已够，无需造数
const ok = skipped || (created.ctrm_deliveries.length > 0 && poolAfter > poolBefore);
const manifest = {
  run_id: RUN_ID, date: DATE_DIR, profile: profileName(), mode: MODE,
  started_at: now.toISOString(), finished_at: new Date().toISOString(),
  env: { erp: erpUrl(), erp_api: erpApiBase(), erp_mall_api: erpMallApiBase(), erp_approval_api: APPROVAL, erp_approval_web: erpApprovalWeb(), ctrm_db: dbLabel() },
  inputs: { contracts: CONTRACTS, per_contract: PER_CONTRACT, nums: NUMS, price: PRICE, goods: baseGood.goods_name, add: ADD },
  goods: { ctrm: baseGood, erp: { id: erpGood.id, name: erpGood.name, categoryId: erpGood.categoryId } },
  created, pool: { before: poolBefore, after: poolAfter, delta, target: POOL_TARGET },
  script_sha256: crypto.createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex'),
  summary: { pass, fail, verdict: skipped ? 'SKIP' : ok ? 'PASS' : 'FAIL' },
  assertions,
};
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
const pendingList = created.contracts.filter(c => c.state === 'PENDING_AUDIT');
fs.writeFileSync(path.join(OUT, 'summary.md'), [
  `# ERP 造提货单池 — ${RUN_ID}`, '',
  `- 档位: ${profileName()} / 环境: ${erpUrl()} / 模式: ${MODE}`,
  `- 商品: ${baseGood.goods_name}（CTRM ${baseGood.goods_id} ↔ ERP ${erpGood.id}，同名同商品）`,
  `- 已建: 合同 ${created.contracts.filter(c => !c.reused).length}（生效 ${created.contracts.filter(c => c.state === 'EFFECTIVE').length} / 待审核 ${pendingList.length}）/ ERP 提货单 ${created.deliveries.length} / CTRM 入池 ${created.ctrm_deliveries.length}`,
  `- 池: ${poolBefore} → ${poolAfter}（+${delta}，目标 ≥${POOL_TARGET}）`,
  `- 判定: **${manifest.summary.verdict}**（断言 ${pass} PASS / ${fail} FAIL）`, '',
  pendingList.length ? `> 待审核合同（审批未生效，可重试 \`bash tools/ft tools/qa.mjs approve --code=<合同号>\`）：${pendingList.map(c => c.code).join(', ')}\n` : '',
  '| 提货单 | CTRM id | 合同 | 数量 |', '|---|---|---|---|',
  ...created.ctrm_deliveries.map(d => `| ${d.delivery_no} | ${d.id} | ${d.contract_code} | ${d.num} |`),
].join('\n'));

await db.end();
log(`\n# 证据目录：${OUT}`);
log(`# 结论：${manifest.summary.verdict}（断言 ${pass} PASS / ${fail} FAIL）${pendingList.length ? `，待审核合同 ${pendingList.length} 张` : ''}`);
console.log(JSON.stringify({ ok, out: OUT, mode: MODE, pool: { before: poolBefore, after: poolAfter, delta }, created: { contracts: created.contracts.length, effective: created.contracts.filter(c => c.state === 'EFFECTIVE').length, pending: pendingList.length, deliveries: created.deliveries.length, ctrm: created.ctrm_deliveries.length }, assertions: { pass, fail } }, null, 2));
process.exit(ok ? 0 : 1);
