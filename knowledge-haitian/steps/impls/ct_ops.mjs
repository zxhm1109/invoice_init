// 海天合同模块 · 合同操作（变更/关闭/作废/换月/反点价/点价约束/单边创建/多商品/台账/并发/编号）片段库
// 覆盖 KB 用例：TC-CT-025/028/029/032/033/034/038/039/040/048/050/051
import { api, openDb, baseTT, mkGoods, priceTT, createEffectiveContract } from './ht_lib.mjs';

export default async function run(ctx, args = {}) {
  const mode = args.mode || 'split-change';
  const { conn, q } = await openDb();
  const save = body => api('POST', '/huanghe/tradeTicket/save', body);
  try {
    // ---------- TC-CT-025 变更 TT · 拆分变更 ----------
    if (mode === 'split-change') {
      const pre = await createEffectiveContract({ contractType: 1, num: 100, tag: 'HTAI-SPLIT-PRE' });
      if (!pre.ok) return { ok: false, result: { reason: '前置一口价合同创建失败', pre } };
      const before = (await q('SELECT id,contract_code,status,contract_num FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
      const n = 20;
      const s = await save(baseTT({
        applyType: 3, sourceContractId: pre.contractId, contractNum: n, applyNum: n,
        memo: 'HTAI-SPLIT-' + Date.now(),
        ttDetailAddDTO: { totalAmount: 60000, taxAmount: 4954.13, notTaxAmount: 55045.87, depositAmount: 6000 },
        ttGoodsAddDTOList: [mkGoods({ num: n, allocNum: n })],
      }));
      const id = s.data?.id;
      if (!id) return { ok: false, result: { reason: '拆分 TT 保存失败', resp: s } };
      const cm = await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
      const tt = (await q('SELECT id,status,contract_id,apply_type,source_contract_id FROM dbt_trade_ticket WHERE id=?', [id]))[0];
      const ex = await api('POST', '/huanghe/tradeTicket/examine', { examineId: id, examineStatus: 1, examineContext: 'AITF 拆分生效' });
      const ttAfter = (await q('SELECT id,status,contract_id FROM dbt_trade_ticket WHERE id=?', [id]))[0];
      const parentAfter = (await q('SELECT id,status,contract_num FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
      const child = ttAfter?.contract_id ? (await q('SELECT id,contract_code,status,parent_id,relation_contract_id,contract_num FROM dbt_contract WHERE id=?', [ttAfter.contract_id]))[0] : null;
      const actual = {
        ttId: id, parentBefore: { id: before.id, code: before.contract_code, num: before.contract_num, status: String(before.status) },
        saveCode: s.code, commitCode: cm.code, commitMsg: cm.msg, examineCode: ex.code, examineMsg: ex.msg,
        ttAfter: { status: String(ttAfter?.status), contractId: ttAfter?.contract_id },
        child: child ? { id: child.id, code: child.contract_code, status: String(child.status), parentId: child.parent_id ?? child.relation_contract_id ?? null, num: child.contract_num } : null,
        parentAfter: { status: String(parentAfter?.status), num: parentAfter?.contract_num },
      };
      const ok = cm.code === 0 && ex.code === 0 && !!child && String(child.status) === '5'
        && String(parentAfter.status) === '5' && Number(parentAfter.contract_num) === Number(before.contract_num) - n;
      return { ok, defect: !ok, result: { expect: '拆分 20 吨：生成子合同(生效)，原合同保持生效且数量 100→80', actual } };
    }

    // ---------- TC-CT-028 变更 TT · 尾量关闭（无提货应被业务拦截并提示作废关闭） ----------
    if (mode === 'close-tail') {
      const pre = await createEffectiveContract({ contractType: 1, num: 100, tag: 'HTAI-CLOSETAIL-PRE' });
      if (!pre.ok) return { ok: false, result: { reason: '前置合同创建失败', pre } };
      const before = (await q('SELECT id,contract_code,status,contract_num,delivered_num FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
      const cv = await api('GET', '/huanghe/contract/closeValidate?id=' + pre.contractId);
      const s = await save(baseTT({ applyType: 8, sourceContractId: pre.contractId, tailCloseNum: 0, memo: 'HTAI-CLOSETAIL-' + Date.now() }));
      const id = s.data?.id;
      let tt = null;
      if (id) tt = (await q('SELECT id,status,apply_type FROM dbt_trade_ticket WHERE id=?', [id]))[0];
      const after = (await q('SELECT id,status,contract_num FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
      const actual = { contractId: before.id, contractCode: before.contract_code, deliveredNum: before.delivered_num, closeValidate: { code: cv.code, msg: cv.msg }, saveResp: { code: s.code, msg: s.msg, ttId: id || null }, tt: tt ? { status: String(tt.status), applyType: tt.apply_type } : null, contractAfter: { status: String(after?.status), num: after?.contract_num } };
      const intercepted = s.code !== 0 && !id;
      const ok = intercepted && String(after?.status) === '5';
      return { ok, defect: !ok, result: { expect: '未产生提货的合同发起尾量关闭应被业务拦截并提示作废关闭，合同状态不变', intercepted, actual } };
    }

    // ---------- TC-CT-029 合同作废前置校验（无提货/无资金/无定价的生效合同应可作废） ----------
    if (mode === 'invalid-precheck') {
      const pre = await createEffectiveContract({ contractType: 1, num: 100, tag: 'HTAI-INVALID-PRE' });
      if (!pre.ok) return { ok: false, result: { reason: '前置合同创建失败', pre } };
      const before = (await q('SELECT id,contract_code,status FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
      const s = await save(baseTT({ applyType: 5, sourceContractId: pre.contractId, memo: 'HTAI-INVALID-' + Date.now() }));
      const id = s.data?.id;
      if (!id) return { ok: false, result: { expect: '无提货/无资金/无定价的生效合同作废申请应保存成功', actual: { preContract: before, saveResp: { code: s.code, msg: s.msg } } } };
      const cm = await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
      const ex = await api('POST', '/huanghe/tradeTicket/examine', { examineId: id, examineStatus: 1, examineContext: 'AITF 合同作废' });
      const ttAfter = (await q('SELECT id,status,contract_id,apply_type FROM dbt_trade_ticket WHERE id=?', [id]))[0];
      const after = (await q('SELECT id,status FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
      const actual = { ttId: id, before: { id: before.id, status: String(before.status) }, saveCode: s.code, commitCode: cm.code, commitMsg: cm.msg, examineCode: ex.code, examineMsg: ex.msg, ttAfter: { status: String(ttAfter?.status), applyType: ttAfter?.apply_type }, contractAfter: { status: String(after?.status) } };
      const ok = cm.code === 0 && ex.code === 0 && String(after?.status) === '7';
      return { ok, defect: !ok, result: { expect: '作废申请生效后合同状态=7(已作废)', actual } };
    }

    // ---------- TC-CT-032 定价 · 换月 ----------
    if (mode === 'month') {
      const pre = await createEffectiveContract({ contractType: 2, num: 100, tag: 'HTAI-MONTH-PRE' });
      if (!pre.ok) return { ok: false, result: { reason: '前置基差合同创建失败', pre } };
      const before = (await q('SELECT id,contract_code,status,contract_num,domain_code,version FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
      const n = 10;
      const s = await save(baseTT({
        applyType: 6, sourceContractId: pre.contractId, contractNum: n, applyNum: n,
        domainCode: 'M2709', memo: 'HTAI-MONTH-' + Date.now(),
        ttDetailAddDTO: { contractType: 2, totalAmount: 30000, taxAmount: 2477.06, notTaxAmount: 27522.94, depositAmount: 3000 },
        ttGoodsAddDTOList: [mkGoods({ num: n, allocNum: n, domainCode: 'M2709' })],
      }));
      const id = s.data?.id;
      if (!id) return { ok: false, result: { reason: '换月 TT 保存失败', resp: s } };
      const cm = await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
      const ex = await api('POST', '/huanghe/tradeTicket/examine', { examineId: id, examineStatus: 1, examineContext: 'AITF 换月' });
      const ttAfter = (await q('SELECT id,status,contract_id,apply_type FROM dbt_trade_ticket WHERE id=?', [id]))[0];
      const child = ttAfter?.contract_id ? (await q('SELECT id,contract_code,status,parent_id,domain_code,contract_num FROM dbt_contract WHERE id=?', [ttAfter.contract_id]))[0] : null;
      const after = (await q('SELECT id,status,contract_num,domain_code FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
      const actual = { ttId: id, before: { id: before.id, status: String(before.status), num: before.contract_num, domain: before.domain_code }, saveCode: s.code, commitCode: cm.code, commitMsg: cm.msg, examineCode: ex.code, examineMsg: ex.msg, ttAfter: { status: String(ttAfter?.status), contractId: ttAfter?.contract_id }, child: child ? { id: child.id, status: String(child.status), domain: child.domain_code, num: child.contract_num } : null, parentAfter: { status: String(after?.status), num: after?.contract_num, domain: after?.domain_code } };
      const ok = cm.code === 0 && ex.code === 0 && !!child;
      return { ok, defect: !ok, result: { expect: '换月申请生效后生成子合同并变更原合同量/月份', actual } };
    }

    // ---------- TC-CT-033 定价 · 反点价（只能全量） ----------
    if (mode === 'rebate') {
      const pre = await createEffectiveContract({ contractType: 2, num: 100, tag: 'HTAI-REBATE-PRE' });
      if (!pre.ok) return { ok: false, result: { reason: '前置基差合同创建失败', pre } };
      const before = (await q('SELECT id,contract_code,status,contract_num FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
      // 部分量反点价应被拦截
      const part = await save(baseTT({
        applyType: 7, sourceContractId: pre.contractId, contractNum: 10, applyNum: 10,
        memo: 'HTAI-REBATE-PART-' + Date.now(),
        ttDetailAddDTO: { contractType: 2, totalAmount: 30000, taxAmount: 2477.06, notTaxAmount: 27522.94, depositAmount: 3000 },
        ttGoodsAddDTOList: [mkGoods({ num: 10, allocNum: 10 })],
      }));
      const partId = part.data?.id;
      if (partId) { try { await api('DELETE', '/huanghe/tradeTicket/delete?id=' + partId); } catch {} }
      // 全量反点价
      const full = await save(baseTT({
        applyType: 7, sourceContractId: pre.contractId, contractNum: 100, applyNum: 100,
        memo: 'HTAI-REBATE-FULL-' + Date.now(),
        ttDetailAddDTO: { contractType: 2, totalAmount: 300000, taxAmount: 24770.64, notTaxAmount: 275229.36, depositAmount: 30000 },
        ttGoodsAddDTOList: [mkGoods({ num: 100, allocNum: 100 })],
      }));
      const fullId = full.data?.id;
      let flow = null;
      if (fullId) {
        const cm = await api('GET', '/huanghe/tradeTicket/commit?id=' + fullId);
        const ex = await api('POST', '/huanghe/tradeTicket/examine', { examineId: fullId, examineStatus: 1, examineContext: 'AITF 反点价' });
        const tt = (await q('SELECT id,status,contract_id FROM dbt_trade_ticket WHERE id=?', [fullId]))[0];
        const after = (await q('SELECT id,status,contract_num FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
        flow = { ttId: fullId, commitCode: cm.code, commitMsg: cm.msg, examineCode: ex.code, examineMsg: ex.msg, ttStatus: String(tt?.status), contractAfter: { status: String(after?.status), num: after?.contract_num } };
      }
      const actual = { contractId: before.id, beforeStatus: String(before.status), partResp: { code: part.code, msg: part.msg, savedId: partId || null }, fullResp: { code: full.code, msg: full.msg, savedId: fullId || null }, flow };
      const ok = part.code !== 0 && !partId && full.code === 0 && !!fullId;
      return { ok, defect: !ok, result: { expect: '反点价部分量被拦截(code≠0)；全量保存成功', actual } };
    }

    // ---------- TC-CT-034 定价 TT 禁作废/驳回 ----------
    if (mode === 'price-forbidden') {
      const pre = await createEffectiveContract({ contractType: 2, num: 100, tag: 'HTAI-PRICE4BID-PRE' });
      if (!pre.ok) return { ok: false, result: { reason: '前置基差合同创建失败', pre } };
      const ord = (await q('SELECT id,num,price_order_num FROM dbt_contract_order WHERE id=?', [pre.orderId]))[0];
      const s = await save(priceTT({ contractId: pre.contractId, orderId: ord.id, num: 5, applyNum: 5, memo: 'HTAI-PRICE4BID-' + Date.now() }));
      const id = s.data?.id;
      if (!id) return { ok: false, result: { reason: '点价 TT 保存失败', resp: s } };
      const cm = await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
      const afterCommit = (await q('SELECT id,status,apply_type,source_contract_id FROM dbt_trade_ticket WHERE id=?', [id]))[0];
      const inv = await api('GET', '/huanghe/tradeTicket/invalid?id=' + id);
      const afterInv = (await q('SELECT id,status FROM dbt_trade_ticket WHERE id=?', [id]))[0];
      const rej = await api('POST', '/huanghe/tradeTicket/examine', { examineId: id, examineStatus: 2, examineContext: 'AITF 定价驳回探测' });
      const afterRej = (await q('SELECT id,status FROM dbt_trade_ticket WHERE id=?', [id]))[0];
      const actual = {
        ttId: id, applyType: afterCommit?.apply_type, sourceContractId: afterCommit?.source_contract_id,
        commitCode: cm.code, commitMsg: cm.msg, statusAfterCommit: String(afterCommit?.status),
        invalidResp: { code: inv.code, msg: inv.msg, statusAfter: String(afterInv?.status) },
        rejectResp: { code: rej.code, msg: rej.msg, statusAfter: String(afterRej?.status) },
      };
      const invOk = !(inv.code === 0 && String(afterInv?.status) === '6' && String(afterCommit?.status) === '5') && !(inv.code === 0 && String(afterCommit?.status) === '5');
      const rejOk = !(rej.code === 0 && String(afterRej?.status) === '6' && String(afterCommit?.status) === '5');
      const ok = invOk && rejOk;
      return { ok, defect: !ok, result: { expect: '已完成/成交分配的定价 TT 不可作废(不置 6)也不可驳回(不置 6)', actual } };
    }

    // ---------- TC-CT-038 / TC-CT-039 采购/销售合同单独创建 ----------
    if (mode === 'single-buy' || mode === 'single-sell') {
      const buy = mode === 'single-buy';
      const base = buy
        ? baseTT({ salesType: 1, buyerId: 2, buyerName: '上海甜头菜供应链有限公司', sellerId: 1829, sellerName: '#上海虹口粒粒面', memo: 'HTAI-SINGLEBUY-' + Date.now() })
        : baseTT({ salesType: 2, memo: 'HTAI-SINGLESELL-' + Date.now() });
      const s = await save(base);
      const id = s.data?.id;
      if (!id) return { ok: false, result: { reason: 'save 失败', resp: s } };
      const cm = await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
      const ex = await api('POST', '/huanghe/tradeTicket/examine', { examineId: id, examineStatus: 1, examineContext: 'AITF 单边合同生效' });
      const tt = (await q('SELECT id,status,contract_id,sales_type FROM dbt_trade_ticket WHERE id=?', [id]))[0];
      const ct = tt?.contract_id ? (await q('SELECT id,contract_code,status,sales_type FROM dbt_contract WHERE id=?', [tt.contract_id]))[0] : null;
      const all = await q('SELECT id,sales_type,status FROM dbt_contract WHERE id=?', [tt?.contract_id || 0]);
      const actual = { ttId: id, saveCode: s.code, commitCode: cm.code, examineCode: ex.code, tt: { status: String(tt?.status), salesType: tt?.sales_type }, contracts: all.map(c => ({ id: c.id, salesType: c.sales_type, status: String(c.status) })) };
      const ok = cm.code === 0 && ex.code === 0 && String(ct?.status) === '5' && Number(ct?.sales_type) === (buy ? 1 : 2) && all.length === 1;
      return { ok, defect: !ok, result: { expect: `仅生成 1 张${buy ? '采购' : '销售'}合同并以生效中结束，不自动生成反向合同`, actual } };
    }

    // ---------- TC-CT-040 多商品合同 TT 新增与生效 ----------
    if (mode === 'multi-goods') {
      const g1 = mkGoods({ goodsId: 1690004, goodsName: '豆粕,惠禹,广西,43%,50kg', num: 60, allocNum: 60, unitPrice: 3000 });
      const g2 = mkGoods({ goodsId: 278, goodsName: '广西,惠禹,43%,50kg', num: 40, allocNum: 40, unitPrice: 3000, brandId: 29, brand: '惠禹', modelSpec: '广西,43%,50kg' });
      const s = await save(baseTT({ contractNum: 100, applyNum: 100, memo: 'HTAI-MULTI-' + Date.now(), ttGoodsAddDTOList: [g1, g2] }));
      const id = s.data?.id;
      if (!id) return { ok: false, result: { reason: '多商品 TT 保存失败', resp: s } };
      const cm = await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
      const ex = await api('POST', '/huanghe/tradeTicket/examine', { examineId: id, examineStatus: 1, examineContext: 'AITF 多商品生效' });
      const tt = (await q('SELECT id,status,contract_id FROM dbt_trade_ticket WHERE id=?', [id]))[0];
      const ct = tt?.contract_id ? (await q('SELECT id,contract_code,status,contract_num,total_amount FROM dbt_contract WHERE id=?', [tt.contract_id]))[0] : null;
      const orders = ct ? await q('SELECT id,goods_id,goods_name,num,unit_price from dbt_contract_order WHERE contract_id=? AND is_deleted=0', [ct.id]) : [];
      const pay = ct ? await q('SELECT id,pay_order_no,total_amount FROM dbp_pay_order WHERE contract_id=?', [ct.id]) : [];
      const actual = { ttId: id, saveCode: s.code, commitCode: cm.code, examineCode: ex.code, contract: ct ? { id: ct.id, code: ct.contract_code, status: String(ct.status), num: ct.contract_num, totalAmount: ct.total_amount } : null, orders: orders.map(o => ({ id: o.id, goodsId: o.goods_id, num: o.num, unitPrice: o.unit_price })), orderCount: orders.length, payOrders: pay.map(p => ({ no: p.pay_order_no, amount: p.total_amount })) };
      const ok = cm.code === 0 && ex.code === 0 && !!ct && String(ct.status) === '5' && orders.length === 2 && Number(ct.contract_num) === 100;
      return { ok, defect: !ok, result: { expect: '两行商品明细生成 2 条合同订单，合同生效且总量=100', actual } };
    }

    // ---------- TC-CT-048 合同/TT 台账查询 ----------
    if (mode === 'ledger') {
      const q1 = await api('POST', '/huanghe/contract/query', { pageNum: 1, pageSize: 10 });
      const t1 = await api('POST', '/huanghe/contract/total', {});
      const q2 = await api('POST', '/huanghe/tradeTicket/query', { pageNum: 1, pageSize: 10 });
      const t2 = await api('POST', '/huanghe/tradeTicket/total', {});
      const brief = r => ({ status: r.status, code: r.code, msg: r.msg, dataType: r.data === null || r.data === undefined ? 'null' : (Array.isArray(r.data) ? 'array:' + r.data.length : typeof r.data), rawHead: (r.raw || '').slice(0, 160) });
      const actual = { contractQuery: brief(q1), contractTotal: brief(t1), ttQuery: brief(q2), ttTotal: brief(t2) };
      const ok = q1.code === 0 && t1.code === 0 && q2.code === 0 && t2.code === 0;
      return { ok, defect: !ok, result: { expect: '合同与 TT 台账查询/统计接口均返回 code=0 且有数据载体', actual } };
    }

    // ---------- TC-CT-050 同一合同并发互斥 / 重复提交 ----------
    if (mode === 'concurrent') {
      const s = await save(baseTT({ memo: 'HTAI-CONC-' + Date.now() }));
      const id = s.data?.id;
      if (!id) return { ok: false, result: { reason: 'save 失败', resp: s } };
      const [a, b] = await Promise.all([
        api('GET', '/huanghe/tradeTicket/commit?id=' + id),
        api('GET', '/huanghe/tradeTicket/commit?id=' + id),
      ]);
      const tt = (await q('SELECT id,status,contract_id,contract_code,apply_no FROM dbt_trade_ticket WHERE id=?', [id]))[0];
      const byCode = await q('SELECT id,status,source_apply_no FROM dbt_contract WHERE source_apply_no=?', [tt?.apply_no]);
      const actual = { ttId: id, applyNo: tt?.apply_no, concurrentResp: [{ status: a.status, code: a.code, msg: a.msg }, { status: b.status, code: b.code, msg: b.msg }], ttStatus: String(tt?.status), contractId: tt?.contract_id, contractsByApplyNo: byCode.map(c => ({ id: c.id, status: String(c.status) })), contractCount: byCode.length };
      const ok = byCode.length === 1 && Number(tt?.status) === 2;
      return { ok, defect: !ok, result: { expect: '并发两次提交同一 TT 仅生成 1 张合同（不重复建单），TT 状态=2', actual } };
    }

    // ---------- TC-CT-051 合同编号自动生成与唯一性 ----------
    if (mode === 'contract-code') {
      const a = await createEffectiveContract({ contractType: 1, num: 10, tag: 'HTAI-CODE-A' });
      const b = await createEffectiveContract({ contractType: 1, num: 10, tag: 'HTAI-CODE-B' });
      const codeA = a.contract?.contract_code || null;
      const codeB = b.contract?.contract_code || null;
      const actual = { contractA: { id: a.contractId, code: codeA }, contractB: { id: b.contractId, code: codeB } };
      const shaped = c => typeof c === 'string' && /^[A-Z]/.test(c) && /DP/.test(c) && /\d{8,}/.test(c);
      const ok = !!codeA && !!codeB && codeA !== codeB && shaped(codeA) && shaped(codeB);
      return { ok, defect: !ok, result: { expect: '合同编号自动生成、非空、唯一，且包含抬头/品种码(DP)/日期计数段', actual } };
    }

    return { ok: false, result: { reason: `未知 mode: ${mode}` } };
  } finally { await conn.end(); }
}
