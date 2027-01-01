// UI 用例脚本库 · 合同创建（采购/销售 × 一口价/基差/暂定价）
// 复用 tools/ui/lib/suite.mjs；每条用例真实浏览器填表+提交，断言前端 payload 与 DB 落库。
// 口径：保证金比例由前端按客户+合同类型自动带出（一口价嘉吉=10%，基差/暂定价=5%），
//       用例不写死比例，而是校验「自动带出 > 0」且 payload/DB 与带出值一致；一口价额外校验 10%。
import { dlg, formValue, formFill, formSelect, formRange, goodsControls, goodsInput, typeInto, templateMaster, effectiveByProtocol, assertSalesMirror, pointPrice } from '../lib/suite.mjs';

const TYPES = {
  FIXED: { label: '一口价合同', contractType: 1 },
  BASIS: { label: '基差合同', contractType: 2 },
  TEMP: { label: '暂定价合同', contractType: 3 },
};
const PARTY = {
  purchase: { label: '卖方', name: '嘉吉粮油（南通）有限公司', id: 1680 },
  sale: { label: '买方', name: '#上海虹口粒粒面', id: 1829 },
};

function makeCase(salesType, typeKey) {
  const side = salesType === 1 ? 'purchase' : 'sale';
  const t = TYPES[typeKey];
  const party = PARTY[side];
  const id = `UI-CT-${side === 'purchase' ? 'PUR' : 'SAL'}-${typeKey}`;
  const name = `${side === 'purchase' ? '采购' : '销售'}${t.label}创建（UI真实提交）`;
  const feature = `${side === 'purchase' ? '采购' : '销售'}合同创建`;
  return {
    id, name, feature, module: `M-CT-${side.toUpperCase()}-CREATE`,
    async run(ctx) {
      const { ui, q, assert, ticket, code, save, today, endOfYear } = ctx;
      const m = await templateMaster(q);
      const price = 1000, num = 10, amount = price * num;
      const reqs = [];
      const resps = [];
      const onReq = (r) => { if (r.url().includes('tradeTicket/save')) reqs.push({ url: r.url(), body: r.postData() || '' }); };
      const onResp = async (r) => {
        if (!r.url().includes('tradeTicket/save')) return;
        try { resps.push({ status: r.status(), json: await r.json() }); } catch {}
      };
      ui.page.on('request', onReq);
      ui.page.on('response', onResp);
      try {
        await ui.nav('合同', side === 'purchase' ? '/contract/purchase/apply' : '/contract/sale/apply');
        await ui.waitText(/合同创建/, 15000);
        await ui.page.locator('button:has-text("合同创建")').first().click();
        await ui.waitText(new RegExp(`${side === 'purchase' ? '采购' : '销售'}合同创建`), 15000);
        await ui.sleep(400);
        const d = dlg(ui);
        const memo = `QA-CORE-UI-${id}-${code}`;
        if (side === 'purchase') await formFill(ui, '业务合同编号', code, d);
        await formSelect(ui, '合同类型', t.label, d);
        await formSelect(ui, party.label, party.name, d);
        // 核心口径：前端按客户+合同类型自动带出保证金比例，不手工填
        const ratio = Number(await formValue(ui, '保证金比例', d));
        const expectDeposit = Math.round(amount * ratio / 100 * 100) / 100;
        assert(`${id}-1 客户保证金比例自动带出`, ratio > 0 && (typeKey !== 'FIXED' || ratio === m.ratio),
          typeKey === 'FIXED' ? `自动带出=${m.ratio}（嘉吉/甘泽 10%）` : '自动带出>0', `实际=${ratio}`);
        await formFill(ui, '签订地', '上海', d);
        await formRange(ui, '交提货周期', today, endOfYear, d);
        if (typeKey === 'BASIS') await formFill(ui, '确认价格截止时间', endOfYear + ' 23:59:59', d);
        await formFill(ui, '备注', memo, d);
        // 按表头列语义回填商品行（不依赖全局序号）
        const ctrl =         await goodsControls(ui);
        await goodsInput(ui, '商品名称:select').click();
        await ui.sleep(350);
        await ui.page.locator('.el-select-dropdown__item:visible').filter({ hasText: m.goods.goods_name }).first().click();
        await ui.sleep(450);
        const ctrl2 = await goodsControls(ui);
        if (typeKey === 'BASIS') {
          await goodsInput(ui, '期货合约:select').click();
          await ui.sleep(350);
          const opts = ui.page.locator('.el-select-dropdown__item:visible');
          if (await opts.count() > 0) await opts.first().click();
          await goodsControls(ui);
          await goodsInput(ui, '基差价:值').fill('50');
        }
        if (typeKey === 'TEMP') await goodsInput(ui, '基差价:值').fill('50');
        // 一口价填「单价」列；基差/暂定价填「暂定价」列（该列 el-input-number 标 aria-disabled=true
        // 但真实键盘可输入，用 typeInto 模拟用户键入，不用 JS 赋值绕过）
        if (typeKey === 'FIXED') await goodsInput(ui, '单价:input').fill(String(price));
        else await typeInto(ui, goodsInput(ui, '暂定价:input'), String(price));
        await goodsInput(ui, '数量:input').fill(String(num));
        await ui.sleep(400);
        await ui.shot(`${id}-filled.png`, ctx.suite.out);
        save(`${id}-form.json`, { code, side, type: t.label, ratio, expectDeposit, goods: m.goods.goods_name, price, num, controls: ctrl2 });
        await d.locator('button:has-text("提交")').first().click();
        const done = await ui.waitText(/提交成功|保存成功|成功|失败|错误|异常/, 20000);
        await ui.sleep(1200);
        assert(`${id}-2 UI提交成功`, /成功/.test(done || '') && !/失败|错误|异常/.test(done || ''), '包含成功且无失败提示', (done || '').slice(-120));
        save(`${id}-network.json`, reqs);
        assert(`${id}-3 UI真实发出 tradeTicket/save`, reqs.length > 0, 'POST /huanghe/tradeTicket/save ≥1', `请求数=${reqs.length}`);
        const body = reqs.length ? JSON.parse(reqs[0].body || '{}') : {};
        const det = body.ttDetailAddDTO || {};
        // 基差合同下 priceDepositRatio 为「点价后的保证金比例」(10)，depositRate 为本合同保证金比例(5)，属正常字段分工
        assert(`${id}-4 前端payload保证金口径正确`, Number(det.depositRate) === ratio && Number(det.depositAmount) === expectDeposit,
          `depositRate=${ratio} depositAmount=${expectDeposit}`,
          `priceDepositRatio=${body.priceDepositRatio} depositRate=${det.depositRate} depositAmount=${det.depositAmount}`);
        const rsp = resps[0] || {};
        const rspMsg = String(rsp.json?.message || rsp.json?.msg || '');
        assert(`${id}-4b 后端创建业务成功`, rsp.status === 200 && [0, 200].includes(Number(rsp.json?.code)), 'http=200 code=0/200',
          `http=${rsp.status} code=${rsp.json?.code} msg=${rspMsg}`);
        if (Number(rsp.json?.code) === 505 && /未找到匹配的合同模板配置/.test(rspMsg)) {
          ctx.block(`环境配置缺口：dbb_contract_template_config 缺少 sales_type=${salesType},contract_type=${t.contractType} 的合同模板（后端 505 ${rspMsg}）`);
          return;
        }
        assert(`${id}-5 前端payload方向与商品正确`, Number(body.salesType) === salesType &&
          (side === 'purchase' ? Number(body.sellerId) : Number(body.buyerId)) === party.id &&
          (body.ttGoodsAddDTOList || [])[0]?.goodsId === m.goods.id,
          `salesType=${salesType} partyId=${party.id} goodsId=${m.goods.id}`,
          `salesType=${body.salesType} sellerId=${body.sellerId} buyerId=${body.buyerId} goodsId=${(body.ttGoodsAddDTOList || [])[0]?.goodsId}`);
        const cid = rsp.json?.data?.contract_id || rsp.json?.data?.contractId || rsp.json?.data?.id;
        const c = cid
          ? (await q('SELECT id,contract_code,customer_contract_code,status,deposit_rate,sales_type,contract_num FROM dbt_contract WHERE id=? AND is_deleted=0', [cid]))[0]
          : (await q('SELECT id,contract_code,customer_contract_code,status,deposit_rate,sales_type,contract_num FROM dbt_contract WHERE (customer_contract_code=? OR memo=?) AND is_deleted=0 ORDER BY id DESC LIMIT 1', [code, memo]))[0];
        assert(`${id}-6 合同落库且保证金比例一致`, !!c && Number(c.deposit_rate) === ratio && Number(c.sales_type) === salesType && Number(c.contract_num) === num,
          `deposit_rate=${ratio} sales_type=${salesType} num=${num}`, JSON.stringify(c));
        if (c) {
          ticket(c.contract_code, '合同', c.id, c.customer_contract_code || memo);
          // 表单备注在库里可能截断到 50 字符，用前 30 字符（含用例ID与运行戳）唯一反查
          const tt = (await q('SELECT t.id,t.apply_no,t.apply_type,d.deposit_rate,d.deposit_amount FROM dbt_trade_ticket t JOIN dbt_tt_detail d ON d.apply_id=t.id WHERE t.customer_contract_code=? OR t.memo LIKE ? ORDER BY t.id DESC LIMIT 1', [code, `%${memo.slice(0, 30)}%`]))[0];
          assert(`${id}-7 TT申请落库`, !!tt && Number(tt.deposit_rate) === ratio, 'TT存在且 deposit_rate=' + ratio, JSON.stringify(tt));
          // 生效链路：UI 提交只到待出具（TT.status=2 / 协议.status=1），必须出具协议才真正生效(status=5)
          const ttId = rsp.json?.data?.id || tt?.id;
          const eff = ttId ? await effectiveByProtocol(ctx, ttId, id, expectDeposit) : null;
          assert(`${id}-8 本用例合同已生效`, !!eff && Number(eff.id) === Number(c.id), 'status=5 且为本用例合同', JSON.stringify(eff));
          // 采购一口价生效 → PurchaseToSalesGenService 自动生成关联销售合同
          if (side === 'purchase' && typeKey === 'FIXED') {
            await assertSalesMirror(ctx, c.id, id);
          }
          // 采购基差生效本身不生成销售合同；点价生成新一口价合同后才生成关联销售合同
          if (side === 'purchase' && typeKey === 'BASIS') {
            const nc = await pointPrice(ctx, c.id, num, id);
            if (nc) await assertSalesMirror(ctx, nc.id, `${id}-P`, num);
          }
        }
      } finally { ui.page.off('request', onReq); ui.page.off('response', onResp); }
    },
  };
}

export const cases = [
  makeCase(1, 'FIXED'),
  makeCase(1, 'BASIS'),
  makeCase(1, 'TEMP'),
  makeCase(2, 'FIXED'),
  makeCase(2, 'BASIS'),
  makeCase(2, 'TEMP'),
];
