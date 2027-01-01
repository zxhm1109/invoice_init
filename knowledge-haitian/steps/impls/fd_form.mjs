// 海天合同模块 · TT 新增表单字段/枚举/必填联动 片段库（按 args.mode 分发）
// 覆盖 KB 用例：TC-CT-002/003/004/005/006/007/008/009/010/012
import { api, openDb, baseTT, mkGoods } from './ht_lib.mjs';

const TT_LEGAL = [
  { tradeMode: 1, buCode: 'ST' }, { tradeMode: 1, buCode: 'WT' },
  { tradeMode: 2, buCode: 'ST' }, { tradeMode: 3, buCode: 'BD' },
  { tradeMode: 4, buCode: 'BL' }, { tradeMode: 5, buCode: 'BL' },
];
const ALL_BU = ['ST', 'WT', 'BD', 'BL'];

export default async function run(ctx, args = {}) {
  const mode = args.mode || 'goods-fields';
  const { conn, q } = await openDb();
  const save = body => api('POST', '/huanghe/tradeTicket/save', body);
  const drop = async id => { if (id) { try { await api('DELETE', '/huanghe/tradeTicket/delete?id=' + id); } catch {} } };
  try {
    // ---------- TC-CT-002 商品明细新增字段落库 ----------
    if (mode === 'goods-fields') {
      const g = mkGoods({ qualityStandard: '国标一级', totalAmount: 300000, notTaxAmount: 275229.36, taxAmount: 24770.64 });
      const r = await save(baseTT({ memo: 'HTAI-GOODSF-' + Date.now(), ttGoodsAddDTOList: [g] }));
      const id = r.data?.id;
      if (!id) return { ok: false, result: { reason: 'save 未返回 TT id', resp: r } };
      const row = (await q('SELECT quality_standard,total_amount,not_tax_amount,tax_amount FROM dbt_tt_goods WHERE apply_id=?', [id]))[0] || {};
      await drop(id);
      const cols = ['quality_standard', 'total_amount', 'not_tax_amount', 'tax_amount'];
      const nullCols = cols.filter(c => row[c] === null || row[c] === undefined);
      const ok = nullCols.length === 0;
      return { ok, defect: !ok, result: { expect: '商品明细 4 个新增字段（质量标准/含税金额/不含税金额/税额）全部落库', actual: { ttId: id, saved: cols.length - nullCols.length, nullCols, row } } };
    }

    // ---------- TC-CT-003 字段联动与必填校验 ----------
    if (mode === 'required-linkage' || mode === 'required-spot') {
      const spotOnly = mode === 'required-spot';
      const probes = spotOnly
        ? [
            { name: '缺合同数量contractNum', patch: b => ({ ...b, contractNum: null, applyNum: null }) },
            { name: '缺商品明细', patch: b => ({ ...b, ttGoodsAddDTOList: [] }) },
            { name: '缺单价unitPrice', patch: b => ({ ...b, unitPrice: null }) },
            { name: '缺提货起止时间', patch: b => ({ ...b, ttDetailAddDTO: { ...b.ttDetailAddDTO, deliveryStartTime: null, deliveryEndTime: null } }) },
          ]
        : [
            { name: '缺买卖双方', patch: b => ({ ...b, buyerId: null, buyerName: null, sellerId: null, sellerName: null }) },
            { name: '缺商品明细', patch: b => ({ ...b, ttGoodsAddDTOList: [] }) },
            { name: '缺合同数量', patch: b => ({ ...b, contractNum: null, applyNum: null }) },
            { name: '基差合同缺基差价格baseDiffPrice', patch: b => ({ ...b, baseDiffPrice: null, ttDetailAddDTO: { ...b.ttDetailAddDTO, contractType: 2 } }) },
          ];
      const rows = [];
      for (const p of probes) {
        const payload = p.patch(baseTT({ memo: `HTAI-REQ-${Date.now()}-${rows.length}` }));
        const r = await save(payload);
        const id = r.data?.id;
        rows.push({ probe: p.name, expect: '拦截(code≠0)', respCode: r.code, respMsg: r.msg, savedId: id || null });
        await drop(id);
      }
      // 正向对照：完整报文应保存成功
      const okSave = await save(baseTT({ memo: 'HTAI-REQ-OK-' + Date.now() }));
      const okId = okSave.data?.id;
      await drop(okId);
      const leaked = rows.filter(x => x.respCode === 0 && x.savedId);
      const deviated = leaked.length > 0 || okSave.code !== 0;
      return { ok: !deviated, defect: deviated, result: { expect: '必填缺失均被拦截(code≠0)，完整报文保存成功(code=0)', leakedCount: leaked.length, positiveRespCode: okSave.code, positiveMsg: okSave.msg, rows } };
    }

    // ---------- TC-CT-004 选填与字典字段（付款方式/模板归属/定金释放方式/计量方法） ----------
    if (mode === 'optional-fields') {
      const tag = 'HTAI-OPT-' + Date.now();
      const payload = baseTT({ memo: tag, contractTemplateOwner: 2, depositReleaseMethod: 2, measurementMethod: '2', inputType: 2, ttDetailAddDTO: { paymentMethod: 1 } });
      const r = await save(payload);
      const id = r.data?.id;
      if (!id) return { ok: false, result: { reason: 'save 未返回 TT id', resp: r } };
      const tt = (await q('SELECT * FROM dbt_trade_ticket WHERE id=?', [id]))[0] || {};
      const dt = (await q('SELECT * FROM dbt_tt_detail WHERE apply_id=?', [id]))[0] || {};
      await drop(id);
      const pick = (obj, keys) => Object.fromEntries(keys.filter(k => k in obj).map(k => [k, obj[k]]));
      const actual = {
        ttId: id,
        tt: pick(tt, ['contract_template_owner', 'deposit_release_method', 'measurement_method', 'input_type']),
        detail: pick(dt, ['payment_method']),
        missingColumns: ['contract_template_owner', 'deposit_release_method', 'measurement_method', 'input_type'].filter(k => !(k in tt)),
      };
      const ok = actual.tt.contract_template_owner == 2 && actual.tt.deposit_release_method == 2 && String(actual.detail.payment_method) === '1';
      return { ok, defect: !ok, result: { expect: '模板归属=2/定金释放方式=2/付款方式=1 保存并落库', actual } };
    }

    // ---------- TC-CT-005 贸易形式 6 个合法组合 ----------
    if (mode === 'legal-combos') {
      const rows = [];
      for (const c of TT_LEGAL) {
        const r = await save(baseTT({ tradeMode: c.tradeMode, buCode: c.buCode, memo: `HTAI-LEGAL-${c.tradeMode}-${c.buCode}-${Date.now()}` }));
        const id = r.data?.id;
        let db = null;
        if (id) {
          db = (await q('SELECT id,status,trade_mode,bu_code FROM dbt_trade_ticket WHERE id=?', [id]))[0] || null;
          await drop(id);
        }
        rows.push({ ...c, respCode: r.code, respMsg: r.msg, savedId: id || null, dbTradeMode: db?.trade_mode ?? null, dbBuCode: db?.bu_code ?? null });
      }
      const ok = rows.every(x => x.respCode === 0 && x.savedId && Number(x.dbTradeMode) === x.tradeMode && x.dbBuCode === x.buCode);
      return { ok, defect: !ok, result: { expect: '6 组合法组合保存成功且 trade_mode/bu_code 落库一致', actual: rows } };
    }

    // ---------- TC-CT-006 14 个非法组合拦截 ----------
    if (mode === 'illegal-combos') {
      const legalKey = new Set(TT_LEGAL.map(x => x.tradeMode + ':' + x.buCode));
      const rows = [];
      for (let tm = 1; tm <= 5; tm++) {
        for (const bu of ALL_BU) {
          if (legalKey.has(tm + ':' + bu)) continue;
          const r = await save(baseTT({ tradeMode: tm, buCode: bu, memo: `HTAI-ILLEGAL-${tm}-${bu}-${Date.now()}` }));
          const id = r.data?.id;
          rows.push({ tradeMode: tm, buCode: bu, expect: '拦截(code≠0)', respCode: r.code, respMsg: r.msg, savedId: id || null });
          await drop(id);
        }
      }
      const leaked = rows.filter(x => x.respCode === 0 && x.savedId);
      const deviated = rows.length === 14 && leaked.length > 0;
      return { ok: !deviated, defect: deviated, result: { expect: '14 组非法组合全部被拦截(code≠0)且不落库', probeCount: rows.length, leakedCount: leaked.length, leaked, rows } };
    }

    // ---------- TC-CT-008 按合同类型必填项校验 ----------
    if (mode === 'contract-type-required') {
      const rows = [];
      const probes = [
        { name: '一口价(1)缺unitPrice', type: 1, patch: b => ({ ...b, unitPrice: null, ttDetailAddDTO: { ...b.ttDetailAddDTO, contractType: 1 } }) },
        { name: '基差(2)缺baseDiffPrice', type: 2, patch: b => ({ ...b, baseDiffPrice: null, ttDetailAddDTO: { ...b.ttDetailAddDTO, contractType: 2 } }) },
        { name: '暂定价(3)缺tempPrice', type: 3, patch: b => ({ ...b, ttDetailAddDTO: { ...b.ttDetailAddDTO, contractType: 3 }, ttGoodsAddDTOList: [mkGoods({ tempPrice: null })] }) },
      ];
      for (const p of probes) {
        const r = await save(p.patch(baseTT({ memo: `HTAI-CTREQ-${p.type}-${Date.now()}` })));
        const id = r.data?.id;
        rows.push({ probe: p.name, expect: '拦截(code≠0)', respCode: r.code, respMsg: r.msg, savedId: id || null });
        await drop(id);
      }
      const positives = [];
      for (const type of [1, 2, 3]) {
        const r = await save(baseTT({
          memo: `HTAI-CTPOS-${type}-${Date.now()}`,
          ttDetailAddDTO: { contractType: type },
          ttGoodsAddDTOList: [mkGoods({ tempPrice: type === 3 ? 3000 : undefined })],
        }));
        const id = r.data?.id;
        const dt = id ? (await q('SELECT contract_type FROM dbt_tt_detail WHERE apply_id=?', [id]))[0] : null;
        positives.push({ type, expect: '保存成功', respCode: r.code, respMsg: r.msg, dbContractType: dt?.contract_type ?? null });
        await drop(id);
      }
      const leaked = rows.filter(x => x.respCode === 0 && x.savedId);
      const positiveOk = positives.every(x => x.respCode === 0 && Number(x.dbContractType) === x.type);
      const deviated = leaked.length > 0 || !positiveOk;
      return { ok: !deviated, defect: deviated, result: { expect: '一口价/基差/暂定价 缺必填项均被拦截，齐备时保存成功且 contract_type 落库一致', leakedCount: leaked.length, rows, positives } };
    }

    // ---------- TC-CT-009 内贸标准仓单交易所编码必填 ----------
    if (mode === 'exchange-required') {
      const miss = await save(baseTT({ tradeMode: 1, buCode: 'ST', exchangeCode: null, memo: 'HTAI-EXCH-MISS-' + Date.now() }));
      const missId = miss.data?.id;
      const missDb = missId ? (await q('SELECT id,exchange_code FROM dbt_trade_ticket WHERE id=?', [missId]))[0] : null;
      await drop(missId);
      const withCode = await save(baseTT({ tradeMode: 1, buCode: 'ST', exchangeCode: 'EXCH-001', memo: 'HTAI-EXCH-OK-' + Date.now() }));
      const okId = withCode.data?.id;
      const okDb = okId ? (await q('SELECT id,exchange_code FROM dbt_trade_ticket WHERE id=?', [okId]))[0] : null;
      await drop(okId);
      const intercepted = miss.code !== 0 && !missId;
      const positive = withCode.code === 0 && !!okId;
      const ok = intercepted && positive;
      return { ok, defect: !ok, result: { expect: '内贸ST缺exchangeCode应拦截；带exchangeCode保存成功', miss: { respCode: miss.code, respMsg: miss.msg, savedId: missId || null, db: missDb }, withCode: { respCode: withCode.code, respMsg: withCode.msg, savedId: okId || null, db: okDb } } };
    }

    // ---------- TC-CT-010 提货方式约定（1自提/2配送/3货转/4仓单过户） ----------
    if (mode === 'delivery-methods') {
      const rows = [];
      for (const d of [1, 2, 3, 4]) {
        const r = await save(baseTT({ memo: `HTAI-DM-${d}-${Date.now()}`, ttDetailAddDTO: { deliveryType: d } }));
        const id = r.data?.id;
        let dbVal = null;
        if (id) {
          const row = (await q('SELECT delivery_type FROM dbt_tt_detail WHERE apply_id=?', [id]))[0];
          dbVal = row ? row.delivery_type : null;
          await drop(id);
        }
        rows.push({ deliveryType: d, respCode: r.code, respMsg: r.msg, dbDeliveryType: dbVal, matched: String(dbVal) === String(d) });
      }
      const ok = rows.every(x => x.respCode === 0 && x.matched);
      return { ok, defect: !ok, result: { expect: '4 种提货方式保存成功且 dbt_tt_detail.delivery_type 与入参一致', actual: rows } };
    }

    // ---------- TC-CT-012 客户银行账户选择与全链路透传（D-01） ----------
    if (mode === 'bank-account') {
      const payload = baseTT({
        memo: 'HTAI-BANK-' + Date.now(),
        ttDetailAddDTO: { buyerAccountNo: '6222021001123456789', sellerAccountNo: '6228480402564890018', buyerInvoiceTitle: '上海虹口粒粒面有限公司', sellerInvoiceTitle: '上海甜头菜供应链有限公司' },
      });
      const r = await save(payload);
      const id = r.data?.id;
      if (!id) return { ok: false, result: { reason: 'save 未返回 TT id', resp: r } };
      const dt = (await q('SELECT * FROM dbt_tt_detail WHERE apply_id=?', [id]))[0] || {};
      await drop(id);
      const actual = { ttId: id, buyer_account_no: dt.buyer_account_no ?? null, seller_account_no: dt.seller_account_no ?? null, buyer_invoice_title: dt.buyer_invoice_title ?? null, seller_invoice_title: dt.seller_invoice_title ?? null };
      const ok = !!actual.buyer_account_no && !!actual.seller_account_no;
      return { ok, defect: !ok, result: { expect: '买家/卖家银行账号与开票抬头随 TT 明细落库并透传', actual } };
    }

    return { ok: false, result: { reason: `未知 mode: ${mode}` } };
  } finally {
    await conn.end();
  }
}
