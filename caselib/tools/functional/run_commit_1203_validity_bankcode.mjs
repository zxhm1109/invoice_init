// ============================================================================
// 今日提交功能测试 · 2026-12-03（后端 96773d20 / 前端 439c636，feature_20260929）
// 今日后端 2 笔（逐笔精读 diff，APP.jar 15:35 ≥ 提交 15:33，全部在线）：
//   91adeda2 (09:48) ContractService.validateContractOperableNum 注释掉三处 throw：
//                    ①源合同不存在 ②合同可操作量为0 ③申请量超出可操作量
//                    —— 业务意图：子合同作废回滚时不再因这些守卫被拦截
//   96773d20 (15:33) MCP CustomerTools 创建/更新客户新增 bankCode（行号/联行号）入参映射：
//                    schema 加 bankCode 属性 + create 时 dto.setBankCode + update 时回退 oldEntity
// 入口：
//   POST /huanghe/tradeTicket/save（applyType=3/4,status=1 草稿）→ TtSplitService.saveTradeTicket
//        → contractService.validateContractOperableNum(sourceContractId,contractNum,applyType)
//   静态：MCP CustomerTools schema + setBankCode（执行红线禁调 MCP，改源码核对 + DB 字段核对）
// 冒烟已验证（2026-12-03，完整 A2b payload）：
//   - 源合同不存在(99999999) → http=401 code=404 "No message available"（NPE，非友好 505）
//   - 可操作量=0(238886 delivered=contract_num=1) 拆分1吨 status=1 → code=0 id=2354（放行）
//   - 超量999(238880) status=1 → code=0 id=2355（放行）；status=2 提交仍被 ERP 同步兜底 505
// 用法：bash tools/ft tools/functional/run_commit_1203_validity_bankcode.mjs       （全量）
//       bash tools/ft tools/functional/run_commit_1203_validity_bankcode.mjs --only=CM-G2（单组）
// 证据：reports/functional/<日期>/<后端sha_前端sha>/<HHmmss>/
// ============================================================================
import fs from 'fs';
import { initRun, readSrc } from './ftlib.mjs';
import { openUi } from '../regression/ui_layer.mjs';
import { repoPath } from '../lib/config.mjs';

const B = repoPath('backend') + '';
const CS_SRC = B + '/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/ContractService.java';
const MCP_SRC = B + '/ctrm-mcp/src/main/java/com/funong/ctrm/mcp/tools/base/CustomerTools.java';
const PAYLOAD = 'reports/regression/2026-12-02/6141c1f4_439c6363/174004/A2b-split-payload.json';

const CASE_META = [
  {
    id: 'CM-G1', short: '两提交源码核对', layer: '静态',
    name: '91adeda2 校验移除 + 96773d20 bankCode 映射源码核对',
    api: '只读源码 + git show（不调接口）',
    precondition: '后端仓库已快进至 origin/feature_20260929 HEAD 96773d20',
    source: 'ContractService.java:865-896 / CustomerTools.java:167,240,327,379',
    expected: [
      '三处 throw（源合同不存在/可操作量为0/超量）均已注释',
      'validateContractOperableNum 仍被 TtSplit/TtPrice/TtMonth/TtRebatePrice 调用',
      'MCP 创建/更新客户 schema 均含 bankCode（行号），两处 dto.setBankCode',
      'update 分支 bankCode 为 null 时回退 oldEntity.getBankCode()',
    ],
  },
  {
    id: 'CM-G2', short: '源合同不存在', layer: 'API', defect_ref: 'DEF-VALIDATE-NOSRC-NPE',
    name: '源合同不存在：注释 throw 后未加 null 保护导致 NPE（缺陷候选）',
    api: 'POST /huanghe/tradeTicket/save（applyType=3,status=1 草稿, sourceContractId=99999999）+ 响应证据',
    precondition: '完整 A2b payload 做底，仅把 sourceContractId 置为不存在的 99999999',
    source: 'ContractService.java:868-871（throw 注释后 sourceContract=null，:871 getPriceOrderNum() NPE）',
    expected: [
      '期望：友好业务错误（原 505「源合同不存在，无法执行变更操作」）',
      '实际：http=401 code=404 No message available（NPE 被包装为非业务响应）',
    ],
  },
  {
    id: 'CM-G3', short: '可操作量0放行', layer: 'API',
    name: '合同可操作量为0：注释 throw 后不再拦截，草稿 save 放行',
    api: 'POST /huanghe/tradeTicket/save（applyType=3,status=1 草稿, 238886 delivered=contract_num=1）+ DB 断言 TT 落库',
    precondition: '动态挑 status=5 且 contract_num<=price_order_num+delivered_num+frozen_num 的干净合同',
    source: 'ContractService.java:888-890（throw 注释）',
    expected: [
      'save 返回 code=0，生成草稿 TT（apply_type=3,status=1）',
      'TT 落库 source_contract_id=所选合同、申请数量与 payload 一致',
    ],
  },
  {
    id: 'CM-G4', short: '超量拆分放行', layer: 'API',
    name: '申请量超出可操作量：注释 throw 后草稿放行，提交仍被 ERP 同步兜底',
    api: 'POST /huanghe/tradeTicket/save（applyType=3,status=1 草稿, request=999）+ DB 断言',
    precondition: '238880（可操作量约1吨）请求999吨；完整 payload 对齐前端口径',
    source: 'ContractService.java:891-893（throw 注释）；ERP 同步兜底为既有业务校验',
    expected: [
      '草稿 save code=0（本地校验已移除，不再报「超出可操作量」505）',
      '草稿 TT 落库且申请数量=999',
    ],
  },
  {
    id: 'CM-G5', short: '变更入口UI实测', layer: 'UI',
    name: '合同「变更」入口 UI 实测（本次 91adeda2 改动的 validateContractOperableNum 真实调用链）',
    api: 'headless Chrome：合同列表 → 行菜单「变更」→ 拆分页填数量 → 提交 → 网络留痕 tradeTicket/save(applyType=3) + DB 断言子合同',
    precondition: '本用例专用造数：一口价采购合同 status=5；登录态来自 raw/uistate/logged.json',
    source: 'ContractService.validateContractOperableNum ← TtSplitService.saveTradeTicket（applyType=3）← UI 行菜单「变更」',
    expected: [
      '行菜单「变更」跳转到拆分/变更页（purchase/apply/edit?operateType=split&applyType=3）',
      'UI 真实提交：tradeTicket/save(applyType=3,status=2) 网络留痕',
      '子合同落库（contract_source=2, parent_id=源合同, 数量=拆分量）',
    ],
  },
];

const R = await initRun({
  script: 'tools/functional/run_commit_1203_validity_bankcode.mjs',
  title: '今日提交功能测试 · 2026-12-03 校验移除 + MCP行号',
  case_meta: CASE_META,
  group_label: '今日提交点验证（backend 96773d20 / frontend 439c636）',
});

await R.run(async (R) => {
  const { q, log, saveResp, assert, beginCase, track, post } = R;
  const base = JSON.parse(fs.readFileSync(PAYLOAD, 'utf8'));
  const mkPayload = (o) => ({
    ...base,
    applyType: 3,
    memo: `QA-1203-${R.RUN_ID}-${o.tag}`,
    ...o,
  });

  // ===== CM-G1 静态：两笔提交全部改动点 =====
  if (R.want('CM-G1')) {
    beginCase('CM-G1', '今日两提交源码核对', '91adeda2 / 96773d20');
    const cs = readSrc(CS_SRC), mcp = readSrc(MCP_SRC);
    saveResp('CM-G1-source-snapshots.json', { cs_len: cs.length, mcp_len: mcp.length });
    const d1 = cs.includes('// throw new BusinessException("源合同不存在，无法执行变更操作");')
      && cs.includes('// throw new BusinessException("合同可操作量为0，无法执行变更操作");')
      && cs.includes('// throw new BusinessException("合同拆分/变更量[" + requestNum + "]超出可操作量[" + availableNum + "]，无法执行变更操作");');
    assert('CM-G1-1 三处校验 throw 均已注释（91adeda2）', d1,
      '三处 throw 均注释', `nosrc=${cs.includes('// throw new BusinessException("源合同不存在')} zero=${cs.includes('// throw new BusinessException("合同可操作量为0')} over=${cs.includes('// throw new BusinessException("合同拆分/变更量[')}`);
    const callers = ['TtSplitService', 'TtPriceService', 'TtMonthService', 'TtRebatePriceService']
      .filter(f => { const p = `${B}/ctrm-contract/src/main/java/com/funong/ctrm/contract/service/tthandler/${f}.java`; return readSrc(p).includes('validateContractOperableNum'); });
    assert('CM-G1-2 validateContractOperableNum 仍被拆分/点价/转月/反点价调用', callers.length === 4,
      '四处调用方均在', `callers=${callers.join(',')}`);
    // 关键风险：throw 注释后 sourceContract 为 null 仍继续取值（无 return / null 保护）
    const npeRisk = /if \(sourceContract == null\) \{\s*\/\/ throw new BusinessException\([^)]*\);\s*\}\s*BigDecimal priceOrderNum = ObjectUtil\.defaultIfNull\(sourceContract\.getPriceOrderNum/.test(cs);
    assert('CM-G1-3 ★源合同null无保护（NPE 缺陷根因，静态证据）', npeRisk,
      'throw 注释后无 return，下一行直接 sourceContract.getPriceOrderNum()', `npe_pattern=${npeRisk}`);
    const bankSchema = (mcp.match(/"bankCode"/g) || []).length;
    const bankSet = (mcp.match(/setBankCode\(/g) || []).length;
    assert('CM-G1-4 MCP 创建/更新 schema 均含 bankCode（96773d20）', bankSchema >= 2,
      'schema 两处 bankCode', `count=${bankSchema}`);
    assert('CM-G1-5 MCP 两处 dto.setBankCode（创建 + 更新回退）', bankSet >= 2
      && mcp.includes('args.getString("bankCode") != null') && mcp.includes('oldEntity.getBankCode()'),
      'create 直取 + update 回退', `setCount=${bankSet} fallback=${mcp.includes('oldEntity.getBankCode()')}`);
    // DB 层字段核对（底层 DbbCustomerEntity/CustomerAddDTO 早已支持 bank_code，MCP 仅补映射）
    const { db } = await import('./ftlib.mjs').then(m => m.openDb());
    const cols = await q("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='dbb_customer' AND COLUMN_NAME='bank_code'");
    await db.end();
    assert('CM-G1-6 DB dbb_customer.bank_code 字段存在（MCP 映射落点）', cols.length === 1,
      'bank_code 列存在', JSON.stringify(cols));
  }

  // ===== CM-G2 源合同不存在：缺陷候选 =====
  if (R.want('CM-G2')) {
    beginCase('CM-G2', '源合同不存在（NPE 缺陷候选）', 'DEF-VALIDATE-NOSRC-NPE');
    const p = mkPayload({ tag: 'nosrc', status: 1, sourceContractId: 99999999, sourceContractCode: 'NO-SUCH', customerContractCode: 'QA-1203-NOSRC' });
    saveResp('CM-G2-payload.json', { json: p });
    const r = await post('/huanghe/tradeTicket/save', p);
    saveResp('CM-G2-response.json', r);
    const bad = r.http === 401 && String(r.json.message).includes('No message available');
    // 缺陷候选判定：不是友好业务错误（505+message），而是 NPE 包装后的 401
    assert('CM-G2-1 ★源合同不存在未返回友好业务错误（NPE，缺陷候选）', bad,
      '期望 505「源合同不存在」；实际 401 No message available', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
    assert('CM-G2-2 未生成任何 TT（NPE 在落库前发生）',
      !(await q('SELECT id FROM dbt_trade_ticket WHERE customer_contract_code=?', ['QA-1203-NOSRC'])).length,
      'QA-1203-NOSRC 无 TT', 'queried');
  }

  // ===== CM-G3 可操作量=0 放行 =====
  if (R.want('CM-G3')) {
    beginCase('CM-G3', '可操作量=0 草稿放行', '918-ad2 校验移除正例');
    const rows = await q(`SELECT id,contract_code,contract_num,price_order_num,delivered_num,frozen_num,status
      FROM dbt_contract WHERE is_deleted=0 AND status=5
      AND contract_num<=price_order_num+delivered_num+frozen_num ORDER BY id DESC LIMIT 1`);
    const c = rows[0];
    saveResp('CM-G3-picked-sample.json', { json: c });
    assert('CM-G3-0 命中可操作量=0 的干净合同', !!c,
      'contract_num<=price_order_num+delivered_num+frozen_num', JSON.stringify(c));
    if (c) {
      const code = 'QA-1203-AVAIL0-' + R.RUN_ID.slice(-6);
      const p = mkPayload({ tag: 'avail0', status: 1, sourceContractId: c.id, sourceContractCode: c.contract_code, customerContractCode: code, ttGoodsAddDTOList: base.ttGoodsAddDTOList.map(g => ({ ...g, num: 1, splitNum: 1 })) });
      saveResp('CM-G3-payload.json', { json: p });
      const r = await post('/huanghe/tradeTicket/save', p);
      saveResp('CM-G3-response.json', r);
      assert('CM-G3-1 可操作量=0 草稿 save 不再被拦截（code=0）', R.ok(r),
        'http200+code0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
      const ttId = r.json.data && r.json.data.id;
      track('CM-G3.tt_id', ttId);
      const tt = ttId && (await q('SELECT id,apply_type,status,source_contract_id FROM dbt_trade_ticket WHERE id=?', [ttId]))[0];
      assert('CM-G3-2 TT 落库（apply_type=3,status=1 草稿,source 正确）',
        tt && Number(tt.apply_type) === 3 && Number(tt.status) === 1 && Number(tt.source_contract_id) === Number(c.id),
        'apply_type=3 status=1 source=' + c.id, JSON.stringify(tt));
    }
  }

  // ===== CM-G4 超量拆分放行 =====
  if (R.want('CM-G4')) {
    beginCase('CM-G4', '超量999吨草稿放行', '91adeda2 校验移除正例');
    const src = (await q('SELECT id,contract_code,contract_num,price_order_num,delivered_num,frozen_num,status FROM dbt_contract WHERE is_deleted=0 AND status=5 AND contract_num<=price_order_num+delivered_num+frozen_num+10 ORDER BY id DESC LIMIT 1'))[0];
    saveResp('CM-G4-picked-sample.json', { json: src });
    assert('CM-G4-0 命中可操作量小的干净源合同', !!src, '可操作量<=10', JSON.stringify(src));
    if (src) {
      const code = 'QA-1203-OVER-' + R.RUN_ID.slice(-6);
      const p = mkPayload({ tag: 'over', status: 1, sourceContractId: src.id, sourceContractCode: src.contract_code, customerContractCode: code, ttGoodsAddDTOList: base.ttGoodsAddDTOList.map(g => ({ ...g, num: 999, splitNum: 999 })) });
      saveResp('CM-G4-payload.json', { json: p });
      const r = await post('/huanghe/tradeTicket/save', p);
      saveResp('CM-G4-response.json', r);
      assert('CM-G4-1 超量999草稿 save 不再报「超出可操作量」（code=0）', R.ok(r),
        'http200+code0', `http=${r.http} code=${r.json.code} msg=${R.msg(r)}`);
      const ttId = r.json.data && r.json.data.id;
      track('CM-G4.tt_id', ttId);
      // 口径（2026-12-03 实测）：申请数量落在 dbt_tt_goods.num（dbt_tt_detail 无 num 列，contract_num 此处为 null）
      const detail = ttId && await q(`SELECT d.id,d.contract_num,d.total_amount FROM dbt_tt_detail d WHERE d.apply_id=?`, [ttId]);
      const goods = ttId && await q(`SELECT g.id,g.num,g.unit_price FROM dbt_tt_goods g WHERE g.apply_id=?`, [ttId]);
      saveResp('CM-G4-tt-detail.json', { json: { detail, goods } });
      assert('CM-G4-2 草稿 TT 申请数量=999（DB 断言 dbt_tt_goods.num）',
        !!(goods && goods.some(g => Number(g.num) === 999)),
        'tt_goods.num=999', JSON.stringify({ detail, goods }));
    }
  }

  // ===== CM-G5 UI：本次改动的 validateContractOperableNum 真实 UI 入口（变更，非修改）=====
  if (R.want('CM-G5')) {
    beginCase('CM-G5', '合同「变更」入口 UI 实测（91adeda2 校验改动调用链）', 'applyType=3 → validateContractOperableNum');
    // 造数模板（与回归 UI-C1 同口径：从测试库读主数据，非臆造）
    const tT = (await q('SELECT * FROM dbt_trade_ticket WHERE id=1454'))[0];
    const dT = (await q('SELECT * FROM dbt_tt_detail WHERE apply_id=1454'))[0];
    const gT = (await q('SELECT * FROM dbb_goods WHERE id=282'))[0];
    const cT = (await q('SELECT * FROM dbb_customer WHERE id=1680'))[0];
    const bT = (await q('SELECT * FROM dbb_customer_business WHERE customer_id=1680 AND is_deleted=0 LIMIT 1'))[0];
    assert('CM-G5-0 造数模板主数据齐备', !!(tT && dT && gT && cT && bT),
      'TT模板/明细/商品/客户/业务配置', `tt=${!!tT} det=${!!dT} goods=${!!gT} cust=${!!cT} biz=${!!bT}`);
    if (tT && dT && gT && cT && bT) {
      const TODAY = new Date().toISOString().slice(0, 10);
      const tax = (amt) => ({ totalAmount: amt, notTaxAmount: Math.round(amt / 1.09 * 100) / 100, taxAmount: Math.round((amt - amt / 1.09) * 100) / 100 });
      const goodsBase = { goodsId: gT.id, goodsName: gT.goods_name, goodsCode: gT.goods_code, categoryId: gT.category_id, categoryName: tT.category_name, brandId: gT.brand_id, brand: gT.brand, modelSpec: gT.model_spec_value, modelSpecJson: gT.model_spec_json, unit: '吨', taxRate: 9 };
      const sheetPayload = (code, memo, n = 10) => ({
        corporationCode: tT.corporation_code, categoryCode: tT.category_code, categoryId: tT.category_id,
        categoryName: tT.category_name, salesType: 1, applyType: 1, status: 1,
        buyerId: tT.buyer_id, buyerName: tT.buyer_name, sellerId: cT.id, sellerName: cT.customer_name,
        futureRate: Number(tT.future_rate), taxRate: 9, buCode: tT.bu_code, currency: tT.currency,
        source: 1, deliveryAddress: tT.delivery_address,
        depositReleaseMethod: bT.deposit_rule === 2 ? 0 : 1, weighingBillSettlement: tT.weighing_bill_settlement,
        customerContractCode: code, memo, inputType: 1,
        ttDetailAddDTO: { applyType: 1, contractType: 1, paymentType: dT.payment_type, signTime: TODAY, deliveryStartTime: TODAY, deliveryEndTime: '2026-12-31', weightToleranceRate: Number(dT.weight_tolerance_rate) || 0, stockIds: dT.stock_ids || '', ...tax(n * 1000), depositRate: 0, depositAmount: 0, contractNum: n, signAddress: dT.sign_address || '' },
        ttGoodsAddDTOList: [{ ...goodsBase, num: n, unitPrice: 1000, orderAmount: n * 1000, goodsNum: n }]
      });
      // 后缀必须用完整 RUN_ID（去横线）——slice(-8) 取到的是固定 commit sha，单跑/全量会撞同一合同导致假 FAIL
      const code = `QA-1203-CM5-${R.RUN_ID.replace(/-/g, '')}`;
      const cr = await post('/huanghe/tradeTicket/save', sheetPayload(code, `QA-1203变更入口源-${R.RUN_ID}`, 10));
      saveResp('CM-G5-source-create.json', cr);
      const crId = cr.json.data && cr.json.data.id;
      if (crId) await R.get('/huanghe/tradeTicket/takeEffect?id=' + crId);
      const src = (await q('SELECT id,contract_code,customer_contract_code,status,contract_num FROM dbt_contract WHERE customer_contract_code=? AND sales_type=1 AND is_deleted=0', [code]))[0];
      track('CM-G5.source_contract_id', src && src.id);
      assert('CM-G5-1 变更源合同生效（status=5,num=10）', src && Number(src.status) === 5 && Number(src.contract_num) === 10,
        'status=5 num=10', JSON.stringify(src));
      if (src) {
        const u = await openUi();
        try {
          if (!await u.gotoHome()) throw new Error('UI 登录态失效');
          const netSave = [];
          u.page.on('request', (req) => { if (req.url().includes('tradeTicket/save')) netSave.push({ url: req.url(), body: req.postData() }); });
          await u.nav('合同', '/contract/purchase/list');
          await u.waitText(/合同编号[\s\S]*导出/, 20000);
          await u.filter('customerContractCode', code);
          await u.sleep(1200);
          const rw = u.row(code);
          assert('CM-G5-2 列表命中变更源合同', await rw.count() > 0, '行存在', code);
          const menus = await u.openRowMenu(rw);
          assert('CM-G5-3 行菜单含「变更」（本次改动入口）', menus.includes('变更'), '菜单含变更', menus.join(','));
          await u.clickMenuItem('变更');
          await u.sleep(2500);
          const onSplit = /purchase\/apply\/edit/.test(u.page.url()) && /applyType=3/.test(u.page.url());
          await u.shot('CM-G5-split-page.png', R.OUT);
          assert('CM-G5-4 跳转拆分/变更页（applyType=3）', onSplit, 'url 含 apply/edit + applyType=3', 'url=' + u.page.url());
          const numInput = u.page.locator('.el-table__body .el-input-number input').first();
          if (await numInput.count() === 0) throw new Error('拆分数量输入框未找到');
          await numInput.click({ clickCount: 3 });
          await numInput.fill('5');
          await u.page.keyboard.press('Tab');
          await u.sleep(800);
          await u.page.locator('button:has-text("提交")').last().click();
          const doneTxt = await u.waitText(/保存成功|提交成功|失败|错误|异常/, 20000);
          await u.shot('CM-G5-after-submit.png', R.OUT);
          fs.writeFileSync(`${R.OUT}/CM-G5-net-save.json`, JSON.stringify(netSave, null, 2));
          assert('CM-G5-5 UI 提交变更成功', /保存成功|提交成功/.test(doneTxt || ''), '提示=保存成功', (doneTxt || '').slice(-80));
          const body0 = netSave.length ? JSON.parse(netSave[0].body || '{}') : {};
          assert('CM-G5-6 ★UI 真实发出变更 save(applyType=3,status=2)——本次校验改动调用链',
            netSave.length > 0 && Number(body0.applyType) === 3 && Number(body0.status) === 2,
            'tradeTicket/save applyType=3 status=2', `请求数=${netSave.length} applyType=${body0.applyType} status=${body0.status} sourceId=${body0.sourceContractId}`);
          await u.sleep(1500);
          const child = (await q('SELECT id,contract_code,contract_source,parent_id,status,contract_num FROM dbt_contract WHERE parent_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [src.id]))[0];
          saveResp('CM-G5-child-contract.json', { json: child });
          assert('CM-G5-7 变更子合同落库（contract_source=2, 数量=5）',
            child && Number(child.contract_source) === 2 && Number(child.parent_id) === Number(src.id) && Math.abs(Number(child.contract_num) - 5) < 0.01,
            'source=2 parent=源 num=5', JSON.stringify(child));
        } finally {
          await u.close();
        }
      }
    }
  }
});
