// UI 用例脚本库 · 提货单真实链路（ERP 创建同步 CTRM + 采购提货确认自动生成销售提货单）
// 业务口径（用户确认）：
//   1) 提货单必须从 ERP 创建后同步到 CTRM（source=1），CTRM 自造提货单无法正常执行；
//   2) 销售提货单不手动创建，采购提货单添加合同并 UI 确认提货后自动生成销售提货单（relation_id 互指）。
// 复用：ERP 造数直接调 qa.mjs seed（不重造 ERP 链路）；UI 确认复用 lib/suite.mjs 的 confirmDeliveryByUi。
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { confirmDeliveryByUi } from '../lib/suite.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CASELIB = path.resolve(HERE, '../../..');

/** 干净采购提货单池（与回归 pickDelivery / seed 同口径，且必须是 ERP 同步来源 source=1） */
const CLEAN_DELIVERY_SQL = `SELECT d.id,d.delivery_no,d.delivery_num,d.delivery_status,d.is_matched,d.sales_type,
    d.source,d.relation_id,d.goods_name,d.category_id,d.category_name,
    d.buyer_id,d.buyer_name,d.seller_id,d.seller_name,d.created_at
  FROM dbt_contract_delivery d
  WHERE d.delivery_status=3 AND d.is_matched=2 AND d.is_deleted=0 AND d.sales_type=1
    AND d.source=1 AND d.relation_id IS NULL AND d.delivery_num BETWEEN 1 AND 100
    AND NOT EXISTS (SELECT 1 FROM dbt_contract_delivery_detail dd WHERE dd.contract_delivery_id=d.id)
    AND NOT EXISTS (SELECT 1 FROM dbt_contract_delivery x JOIN dbt_contract_delivery_detail xd ON xd.contract_delivery_id=x.id WHERE x.delivery_no=d.delivery_no)
    AND NOT EXISTS (SELECT 1 FROM dbp_pay_order po WHERE po.delivery_no=d.delivery_no)
  ORDER BY d.id DESC LIMIT 1`;

export const cases = [
  {
    id: 'UI-DL-ERP-SYNC',
    name: 'ERP 创建提货单并同步到 CTRM（UI 可见性验证）',
    feature: '提货单创建',
    module: 'M-DL-ERP-SYNC',
    async run(ctx) {
      const { ui, q, assert, ticket, save, block } = ctx;
      const t0 = new Date().toISOString().replace('T', ' ').slice(0, 19);
      let seedOut = '';
      try {
        seedOut = execFileSync('bash', ['tools/ft', 'tools/qa.mjs', 'seed', '--add=1'], {
          cwd: CASELIB, encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (e) {
        seedOut = `${e.stdout || ''}\n${e.stderr || ''}`;
      }
      ctx.save('UI-DL-ERP-SYNC-seed.json', { log: seedOut.slice(-20000) });
      if (!/✓.*CTRM 已收到/.test(seedOut)) {
        const reason = (seedOut.split('\n').filter(l => /✗|40001|code=-201|失败|异常/.test(l)).slice(0, 3).join(' | ') || 'ERP 未返回同步成功证据').slice(0, 300);
        assert('UI-DL-ERP-SYNC-1 ERP 创建并同步提货单成功', false, 'seed 输出含 CTRM 已收到', reason);
        block('ERP 造数同步链路不可用：' + reason);
        return;
      }
      assert('UI-DL-ERP-SYNC-1 ERP 创建并同步提货单成功', true, 'seed 输出含 CTRM 已收到', 'ERP 真实创建并推送');
      const rows = await q(`SELECT id,delivery_no,delivery_num,delivery_status,is_matched,sales_type,source,relation_id,goods_name
        FROM dbt_contract_delivery WHERE source=1 AND sales_type=1 AND created_at>=? ORDER BY id DESC LIMIT 5`, [t0]);
      const d = rows[0];
      assert('UI-DL-ERP-SYNC-2 CTRM 收到本轮新单', !!d, '存在 created_at>=运行起点 的新提货单', JSON.stringify(rows));
      if (!d) return;
      ticket(d.delivery_no, '提货单', d.id, `ERP同步 source=1 ${d.delivery_no}`);
      assert('UI-DL-ERP-SYNC-3 下游推送口径(source=1/待提货3/未匹配2/采购1)',
        String(d.source) === '1' && Number(d.delivery_status) === 3 && Number(d.is_matched) === 2 && Number(d.sales_type) === 1,
        'source=1 status=3 matched=2 sales_type=1', JSON.stringify(d));
      assert('UI-DL-ERP-SYNC-4 delivery_no 为 ERP 提单内部ID', /^\d+$/.test(String(d.delivery_no)),
        '纯数字 ERP 提单 id', String(d.delivery_no));
      // UI 只读验证：按 deliveryNo 过滤，列表真实可见该 ERP 同步单
      await ui.nav('提货', '/delivery/purchase/apply');
      const ok = await ui.waitText(/提货单ID|提货总量/, 20000);
      await ui.filter('deliveryNo', String(d.delivery_no));
      const rw = ui.row(String(d.delivery_no));
      const visible = (await rw.count()) > 0;
      assert('UI-DL-ERP-SYNC-5 UI 列表可见该 ERP 同步提货单', ok && visible,
        `UI 命中 ${d.delivery_no}`, `列表加载=${ok} 命中行=${await rw.count()}`);
      save('UI-DL-ERP-SYNC-delivery.json', d);
    },
  },
  {
    id: 'UI-DL-PUR-CONFIRM',
    name: '采购提货单添加合同并确认提货 → 自动生成销售提货单（UI 真实点击）',
    feature: '提货单确认与销售联动',
    module: 'M-DL-PUR-CONFIRM',
    async run(ctx) {
      const { ui, q, post, assert, ticket, save, block } = ctx;
      const del = (await q(CLEAN_DELIVERY_SQL))[0];
      if (!del) {
        assert('UI-DL-PUR-CONFIRM-0 存在 ERP 同步的干净采购提货单', false, '≥1 张', '0 张');
        block('环境无干净采购提货单（source=1/delivery_status=3/is_matched=2/无明细无付款单），请先执行 qa.mjs seed');
        return;
      }
      save('UI-DL-PUR-CONFIRM-sample.json', del);
      // 选一张已生效的一口价采购合同与订单（数量足够覆盖提货单）
      const c = (await q(`SELECT c.id,c.contract_code,c.contract_num,c.deposit_rate,c.sales_type
        FROM dbt_contract c JOIN dbt_contract_order o ON o.contract_id=c.id
        WHERE c.sales_type=1 AND c.contract_type=1 AND c.status=5 AND c.is_deleted=0 AND o.is_deleted=0
          AND c.contract_num >= ? AND (o.num - o.delivered_num - o.in_transit_num - o.frozen_num) >= ?
        ORDER BY c.id DESC LIMIT 1`, [del.delivery_num, del.delivery_num]))[0];
      const order = c ? (await q('SELECT id,num,delivered_num,in_transit_num,frozen_num FROM dbt_contract_order WHERE contract_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [c.id]))[0] : null;
      if (!c || !order) {
        assert('UI-DL-PUR-CONFIRM-1 存在可匹配的已生效一口价采购合同', false, '≥1 张', '无');
        block('环境无可匹配的已生效采购合同（contract_num/left_num 覆盖提货量）');
        return;
      }
      // 商品/品类/买卖方主数据全部取自提货单与合同订单真源，不臆造
      const good = (await q('SELECT id,goods_name FROM dbb_goods WHERE goods_name=?', [del.goods_name]))[0]
        || (await q('SELECT goods_id id,goods_name FROM dbt_contract_delivery_detail WHERE goods_name=? LIMIT 1', [del.goods_name]))[0] || {};
      // 采购提货单添加合同（与回归 A5 同口径）
      const r5 = await post('/huanghe/contractDelivery/saveDetail', {
        deliveryId: del.id,
        deliveryDetailAddDTOList: [{
          contractId: c.id, contractOrderId: order.id, goodsId: good.id, goodsName: del.goods_name,
          categoryId: del.category_id, categoryName: del.category_name, applyNum: del.delivery_num, deliveryPrice: 1000,
          contractCode: c.contract_code, salesType: 1, buyerId: del.buyer_id, buyerName: del.buyer_name,
          sellerId: del.seller_id, sellerName: del.seller_name, unit: '吨', taxRate: 9,
        }],
      });
      save('UI-DL-PUR-CONFIRM-addContract.json', r5);
      assert('UI-DL-PUR-CONFIRM-2 采购提货单添加合同成功', r5.http === 200 && [0, 200].includes(Number(r5.json?.code)),
        'http=200 code=0', `http=${r5.http} code=${r5.json?.code} msg=${r5.json?.message || r5.json?.msg || ''}`);
      const d5 = (await q('SELECT is_matched,apply_num FROM dbt_contract_delivery WHERE id=?', [del.id]))[0];
      assert('UI-DL-PUR-CONFIRM-3 添加合同后全量匹配(is_matched=3)', d5 && Number(d5.is_matched) === 3 && Number(d5.apply_num) === Number(del.delivery_num),
        `is_matched=3 apply_num=${del.delivery_num}`, JSON.stringify(d5));
      // UI 真实点击「提货」并确认弹窗
      let uiOk = true, uiErr = '';
      try { await confirmDeliveryByUi(ui, del.delivery_no, ctx.suite.out); }
      catch (e) { uiOk = false; uiErr = String(e.message || e).slice(0, 300); }
      assert('UI-DL-PUR-CONFIRM-4 UI 确认提货成功(提货菜单→弹窗确定)', uiOk, '提示=提货成功', uiOk ? 'UI全流程真实点击' : uiErr);
      const d4 = (await q('SELECT delivery_status,delivery_no FROM dbt_contract_delivery WHERE id=?', [del.id]))[0];
      const det4 = await q('SELECT delivery_status FROM dbt_contract_delivery_detail WHERE contract_delivery_id=?', [del.id]);
      assert('UI-DL-PUR-CONFIRM-5 采购提单→待结算(4)/明细→完成(5)',
        d4 && Number(d4.delivery_status) === 4 && det4.length > 0 && det4.every(x => Number(x.delivery_status) === 5),
        'status=4 all detail=5', `status=${(d4 || {}).delivery_status} details=${JSON.stringify(det4.map(x => x.delivery_status))}`);
      // 核心断言：销售提货单自动生成，禁止手动创建
      const sales = await q(`SELECT id,delivery_no,delivery_status,sales_type,source,relation_id,delivery_num,apply_num
        FROM dbt_contract_delivery WHERE relation_id=? AND sales_type=2 AND is_deleted=0`, [del.id]);
      save('UI-DL-PUR-CONFIRM-sales-delivery.json', sales);
      assert('UI-DL-PUR-CONFIRM-6 自动生成销售提货单(不手动创建)', sales.length > 0,
        'sales_type=2 且 relation_id=采购提货单ID', JSON.stringify(sales));
      // 销售提货单 apply_num=采购提货量；delivery_num 为实际提货量，初始 0（历史 251 张同口径），不作等值断言
      const sd = sales[0] || {};
      const sdet = sd.id ? (await q('SELECT apply_num,delivery_status,contract_code FROM dbt_contract_delivery_detail WHERE contract_delivery_id=?', [sd.id])) : [];
      assert('UI-DL-PUR-CONFIRM-7 销售提货单申请量/明细跟随采购提货单',
        Number(sd.apply_num) === Number(del.delivery_num) && sdet.length > 0 &&
        sdet.every(x => Number(x.apply_num) === Number(del.delivery_num) && Number(x.delivery_status) === 5),
        `apply_num=${del.delivery_num} 明细apply_num=${del.delivery_num} status=5`,
        JSON.stringify({ apply_num: sd.apply_num, delivery_num: sd.delivery_num, details: sdet }));
      ticket(del.delivery_no || String(del.id), '提货单', del.id, `${c.contract_code} → ${del.delivery_no} → 销售提货单 ${sales[0]?.delivery_no || '无'}`);
    },
  },
];
