// 海天恒创 CTRM 一期 · UI 真实浏览器用例（haitian-full 档专用）
// 硬口径：
//   1) 海天未对接 ERP，全程不调用 qa.mjs seed / ERP 网关 / source=1 下游推送单；
//   2) 提货单由海天 CTRM 自身 UI 新建（知识库 TC-DH-001），非 ERP 同步；
//   3) 主数据全部从 haitian-ctrm 实时查询，不复用甲农硬编码客户/商品 id；
//   4) 每条用例产出「过程截图（home/form/filled/result）+ DB 真源测试单号 + 网络留痕」。
import { dlg, formValue, formFill, formSelect, formRange, goodsControls, goodsInput, templateMaster } from '../lib/suite.mjs';

const today = () => new Date().toISOString().slice(0, 10);
const endOfYear = () => new Date().getFullYear() + '-12-31';
const stamp = () => Date.now().toString(36).toUpperCase();

/** 海天主数据真源：优先复用与知识库一致的商品/客户，不存在则取库内可用记录 */
async function haitianMaster(q) {
  const goods = (await q('SELECT id,goods_name FROM dbb_goods WHERE is_deleted=0 ORDER BY (id=282) DESC, id ASC LIMIT 1'))[0];
  const cust = (await q('SELECT id,customer_name FROM dbb_customer WHERE is_deleted=0 ORDER BY (id=1680) DESC, id ASC LIMIT 1'))[0];
  const bl = cust ? (await q('SELECT contract_deposit_ratio FROM dbb_customer_business WHERE customer_id=? AND is_deleted=0 ORDER BY id DESC LIMIT 1', [cust.id]))[0] : null;
  if (!goods || !cust) throw new Error('haitian-ctrm 缺少可用商品/客户主数据');
  return { goods, cust, ratio: Number(bl?.contract_deposit_ratio || 10) };
}

export const cases = [
  {
    id: 'HT-UI-HOME',
    name: '海天 CTRM 首页登录态与项目边界（无 ERP 入口）',
    feature: '海天UI登录态',
    module: 'HT-UI-HOME',
    async run(ctx) {
      const { ui, q, assert, ticket, save } = ctx;
      const home = await ui.gotoHome();
      await ui.shot('HT-UI-HOME-entry.png', ctx.suite.out);
      assert('HT-UI-HOME-1 海天首页已登录且框架就绪', !!home, 'gotoHome 返回非空页面文本', (home || '').slice(0, 120));
      const body = await ui.text();
      assert('HT-UI-HOME-2 页面无 ERP 提货单同步入口', !/ERP\s*创建提货单|ERP\s*同步/.test(body), '未出现 ERP 建单文案', '未出现');
      const c = (await q('SELECT id,contract_code,sales_type,status FROM dbt_contract WHERE is_deleted=0 ORDER BY id DESC LIMIT 1'))[0];
      assert('HT-UI-HOME-3 haitian-ctrm 真源可读', !!c, 'dbt_contract 存在有效合同', JSON.stringify(c));
      if (c) ticket(c.contract_code, '合同', c.id, '海天环境真源单据（首页登录态核验）');
      save('HT-UI-HOME-entry.json', { home: (home || '').slice(0, 500), contract: c, url: ui.page.url(), meta: ui.meta });
    },
  },
  {
    id: 'HT-UI-CT-PUR-LIST',
    name: '海天采购合同列表查询与 DB 真源一致性（UI 可见性）',
    feature: '海天采购合同',
    module: 'HT-UI-CT-PUR-LIST',
    async run(ctx) {
      const { ui, q, assert, ticket, save } = ctx;
      await ui.nav('合同', '/contract/purchase/list');
      await ui.shot('HT-UI-CT-PUR-LIST-form.png', ctx.suite.out);
      const loaded = await ui.waitText(/合同编号|采购合同|申请单编号/, 20000);
      assert('HT-UI-CT-PUR-LIST-1 采购合同列表加载', !!loaded, '列表表头可见', (loaded || '').slice(0, 120));
      const rows = await q('SELECT id,contract_code,contract_num,sales_type,status FROM dbt_contract WHERE is_deleted=0 AND sales_type=1 ORDER BY id DESC LIMIT 5');
      const top = rows[0];
      assert('HT-UI-CT-PUR-LIST-2 haitian-ctrm 采购合同真源存在', !!top, '≥1 条采购合同', JSON.stringify(rows));
      if (top) {
        // 海天采购合同筛选 key 为 customerContractCode（见 contract/config.js），按 DB 真源合同号查询
        const body = await ui.text();
        const visibleBefore = body.includes(top.contract_code);
        await ui.filter('customerContractCode', top.contract_code);
        const hit = await ui.row(top.contract_code).count();
        assert('HT-UI-CT-PUR-LIST-3 UI 按合同号查询命中 DB 真源', visibleBefore || hit > 0,
          `列表可见或命中 ${top.contract_code}`, `初始可见=${visibleBefore} 筛选命中行数=${hit}`);
        ticket(top.contract_code, '合同', top.id, `海天采购合同列表可见性`);
        save('HT-UI-CT-PUR-LIST-sample.json', top);
      }
      await ui.shot('HT-UI-CT-PUR-LIST-result.png', ctx.suite.out);
    },
  },
  {
    id: 'HT-UI-DL-PUR-ENTRY',
    name: '海天采购提货单自建入口（无 ERP 来源，知识库 TC-DH-001）',
    feature: '海天采购提货单',
    module: 'HT-UI-DL-PUR-ENTRY',
    async run(ctx) {
      const { ui, q, assert, ticket, save } = ctx;
      await ui.nav('提货', '/delivery/purchase/apply');
      await ui.shot('HT-UI-DL-PUR-ENTRY-list.png', ctx.suite.out);
      const loaded = await ui.waitText(/提货单|新增|申请/, 20000);
      assert('HT-UI-DL-PUR-ENTRY-1 采购提货单列表加载', !!loaded, '列表/新增按钮可见', (loaded || '').slice(0, 120));
      const add = ui.page.locator('button:has-text("新增")').first();
      assert('HT-UI-DL-PUR-ENTRY-2 海天自建「新增」入口存在', await add.count() > 0, 'button 新增 存在', `count=${await add.count()}`);
      if (await add.count() > 0) {
        await add.click();
        await ui.sleep(1200);
        await ui.shot('HT-UI-DL-PUR-ENTRY-create.png', ctx.suite.out);
        const formText = await ui.text();
        assert('HT-UI-DL-PUR-ENTRY-3 海天自建提货单页面可见且无 ERP 同步字样',
          /提货单|申请提货|合同/.test(formText) && !/ERP\s*创建|ERP\s*同步/.test(formText),
          '自建表单可见、无 ERP 文案', formText.slice(0, 160));
        const sqlErr = /SQLSyntaxErrorException|Unknown column/.test(formText);
        assert('HT-UI-DL-PUR-ENTRY-3b 海天自建提货单页面无后端 SQL 异常', !sqlErr,
          '无 SQLSyntaxErrorException / Unknown column', sqlErr ? formText.slice(0, 300) : '无异常');
      }
      const d = (await q('SELECT id,delivery_no,delivery_num,delivery_status,source FROM dbt_contract_delivery WHERE is_deleted=0 ORDER BY id DESC LIMIT 1'))[0];
      assert('HT-UI-DL-PUR-ENTRY-4 haitian-ctrm 提货单真源可读', !!d, 'dbt_contract_delivery 有记录', JSON.stringify(d));
      if (d) ticket(d.delivery_no || String(d.id), '提货单', d.id, '海天自建提货单入口核验');
      save('HT-UI-DL-PUR-ENTRY.json', { url: ui.page.url(), delivery: d });
    },
  },
  {
    id: 'HT-UI-CT-PUR-CREATE',
    name: '海天采购一口价合同 UI 真实提交（主数据取自 haitian-ctrm）',
    feature: '海天采购合同创建',
    module: 'HT-UI-CT-PUR-CREATE',
    async run(ctx) {
      const { ui, q, assert, ticket, save, code } = ctx;
      const m = await haitianMaster(q);
      const price = 1000, num = 5, amount = price * num;
      const reqs = [], resps = [];
      const onReq = (r) => { if (r.url().includes('tradeTicket/save')) reqs.push({ url: r.url(), body: r.postData() || '' }); };
      const onResp = async (r) => {
        if (!r.url().includes('tradeTicket/save')) return;
        try { resps.push({ status: r.status(), json: await r.json() }); } catch {}
      };
      ui.page.on('request', onReq);
      ui.page.on('response', onResp);
      try {
        await ui.nav('合同', '/contract/purchase/apply');
        await ui.waitText(/合同创建/, 15000);
        await ui.page.locator('button:has-text("合同创建")').first().click();
        await ui.waitText(/采购合同创建/, 15000);
        await ui.sleep(500);
        const d = dlg(ui);
        await ui.shot('HT-UI-CT-PUR-CREATE-form.png', ctx.suite.out);
        const memo = `QA-HT-UI-CT-PUR-FIXED-${code}`;
        await formFill(ui, '业务合同编号', code, d);
        await formSelect(ui, '合同类型', '一口价合同', d);
        await formSelect(ui, '卖方', m.cust.customer_name, d);
        const ratio = Number(await formValue(ui, '保证金比例', d));
        assert('HT-UI-CT-PUR-CREATE-1 海天保证金比例自动带出', ratio > 0, '>0', `实际=${ratio}`);
        await formFill(ui, '签订地', '上海', d);
        await formRange(ui, '交提货周期', today(), endOfYear(), d);
        await formFill(ui, '备注', memo, d);
        // 海天独立合同创建表单必填项：贸易方式、付款方式、确认价格截止时间、提货地点
        const selectFirst = async (label) => {
          try {
            const f = await d.locator('.el-form-item').filter({ has: ui.page.locator('.el-form-item__label', { hasText: label }) }).first();
            await f.locator('.el-select').first().click();
            await ui.sleep(250);
            const opt = ui.page.locator('.el-select-dropdown__item:visible').first();
            if (await opt.count() > 0) await opt.click();
            await ui.sleep(200);
          } catch {}
        };
        await selectFirst('贸易方式');
        await selectFirst('付款方式');
        await selectFirst('计量方式');
        await formFill(ui, '确认价格截止时间', endOfYear() + ' 23:59:59', d).catch(() => {});
        await formFill(ui, '提货地点', '上海', d).catch(() => {});
        // 海天合同创建为独立表单：先点「添加商品」滚到合同商品区并渲染商品行，再按表头列语义打标
        const addBtn = d.locator('button:has-text("添加商品"), button:has-text("添加")').last();
        if (await addBtn.count() > 0) {
          await addBtn.click({ force: true });
          await ui.sleep(500);
          await ui.shot('HT-UI-CT-PUR-CREATE-goods-dialog.png', ctx.suite.out);
        }
        const goodsCells = await ui.page.evaluate(() => {
          const dialogs = [...document.querySelectorAll('.el-dialog')];
          const vis = dialogs.filter(x => x.offsetParent);
          const d = vis.pop();
          if (!d) return { diag: { dialogs: dialogs.length, vis: vis.length } };
          const allThs = [...d.querySelectorAll('th')];
          const ths = (allThs.filter(x => x.offsetParent && (x.innerText || '').trim()).length ? allThs.filter(x => x.offsetParent && (x.innerText || '').trim()) : allThs)
            .map(x => ({ text: (x.innerText || '').trim().replace(/^\*\s*/, ''), left: Math.round(x.getBoundingClientRect().left) }))
            .sort((a, b) => a.left - b.left);
          const cols = ths.map((t, i) => ({ ...t, right: i + 1 < ths.length ? ths[i + 1].left : t.left + 300 }));
          const titleEl = [...d.querySelectorAll('*')].find(x => x.children.length === 0 && (x.innerText || '').trim() === '合同商品');
          const minTop = titleEl ? titleEl.getBoundingClientRect().bottom : 0;
          const out = {};
          for (const inp of [...d.querySelectorAll('input')]) {
            const rect = inp.getBoundingClientRect();
            if (rect.width <= 0 || rect.top < minTop) continue;
            const left = Math.round(rect.left);
            const col = cols.find(c => left >= c.left - 5 && left < c.right - 5);
            if (col && ['商品名称', '单价', '暂定价', '数量'].includes(col.text) && !out[col.text]) out[col.text] = inp;
          }
          const res = { diag: { dialogs: dialogs.length, vis: vis.length, ths: ths.map(t => t.text), minTop: Math.round(minTop),
            inputs: [...d.querySelectorAll('input')].filter(x => x.getBoundingClientRect().top >= minTop).slice(0, 12)
              .map(x => ({ cls: x.className, ph: x.placeholder, left: Math.round(x.getBoundingClientRect().left), top: Math.round(x.getBoundingClientRect().top) })) } };
          for (const [k, el] of Object.entries(out)) {
            el.setAttribute('data-ui-ht-goods', k);
            res[k] = true;
          }
          return res;
        });
        assert('HT-UI-CT-PUR-CREATE-1b 海天商品行控件可定位', !!goodsCells['商品名称'], '商品名称下拉存在', JSON.stringify(goodsCells));
        if (goodsCells['商品名称']) {
          await ui.page.locator('[data-ui-ht-goods="商品名称"]').first().click();
          await ui.sleep(500);
          const opts = ui.page.locator('.el-select-dropdown__item:visible');
          const hit = opts.filter({ hasText: m.goods.goods_name }).first();
          if (await hit.count() > 0) await hit.click();
          else if (await opts.count() > 0) await opts.first().click();
          await ui.sleep(400);
        }
        if (goodsCells['单价']) await ui.page.locator('[data-ui-ht-goods="单价"]').first().fill(String(price));
        if (goodsCells['暂定价']) {
          const tmp = ui.page.locator('[data-ui-ht-goods="暂定价"]').first();
          if (await tmp.isEnabled()) await tmp.fill(String(price));
        }
        if (goodsCells['数量']) await ui.page.locator('[data-ui-ht-goods="数量"]').first().fill(String(num));
        save('HT-UI-CT-PUR-CREATE-goods.json', { goodsCells, master: m });
        await ui.sleep(300);
        await ui.shot('HT-UI-CT-PUR-CREATE-filled.png', ctx.suite.out);
        save('HT-UI-CT-PUR-CREATE-payload.json', { code, memo, master: m, ratio, price, num, amount });
        await d.locator('button:has-text("提交")').first().click();
        const done = await ui.waitText(/提交成功|保存成功|成功|失败|错误|异常/, 20000);
        await ui.sleep(1000);
        await ui.shot('HT-UI-CT-PUR-CREATE-result.png', ctx.suite.out);
        assert('HT-UI-CT-PUR-CREATE-2 UI提交成功', /成功/.test(done || '') && !/失败|错误|异常/.test(done || ''), '包含成功且无失败', (done || '').slice(-160));
        assert('HT-UI-CT-PUR-CREATE-3 真实发出 tradeTicket/save', reqs.length > 0, 'POST tradeTicket/save ≥1', `请求数=${reqs.length}`);
        const rsp = resps[0] || {};
        const rspMsg = String(rsp.json?.message || rsp.json?.msg || '');
        assert('HT-UI-CT-PUR-CREATE-4 后端创建成功', rsp.status === 200 && [0, 200].includes(Number(rsp.json?.code)), 'http=200 code=0/200',
          `http=${rsp.status} code=${rsp.json?.code} msg=${rspMsg}`);
        const created = (await q('SELECT id,contract_code,customer_contract_code,status,sales_type,contract_num FROM dbt_contract WHERE customer_contract_code=? OR memo LIKE ? ORDER BY id DESC LIMIT 1', [code, `%${memo.slice(0, 25)}%`]))[0];
        assert('HT-UI-CT-PUR-CREATE-5 合同落库 haitian-ctrm', !!created && Number(created.sales_type) === 1 && Number(created.contract_num) === num,
          `sales_type=1 contract_num=${num}`, JSON.stringify(created));
        if (created) ticket(created.contract_code, '合同', created.id, memo);
        save('HT-UI-CT-PUR-CREATE-network.json', { reqs, resps, created });
      } finally { ui.page.off('request', onReq); ui.page.off('response', onResp); }
    },
  },
];
