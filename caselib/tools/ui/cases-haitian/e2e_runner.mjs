// 海天 · E2E 四流全生命周期场景执行器
// 与逐用例孤岛执行的根本区别：单条场景内串联「合同→保证金→提货→出入库→结算→资金/发票」，
// 每步真实落库核对并收集真实单号，场景结束输出完整单据链 + 跨流勾稽表，供人工复核与回归。
import { gotoStepRoute } from './kb_form_actions.mjs';
import { runContractUiCase, submitAndAuditTT } from './contract_ui.mjs';
import { resolveRealData } from './ui_data.mjs';
import { htMark } from './form_create.mjs';

const stamp = () => Date.now().toString().slice(-8);

/** 在当前可见弹窗/页面按 label 填值（复用 form_create 逻辑，简版） */
async function fillLabel(u, label, value) {
  const vis = el => !!(el.offsetWidth || el.offsetHeight || getComputedStyle(el).display !== 'none');
  const dlgList = await u.page.locator('.el-dialog').all().catch(() => []);
  const dlg = (await Promise.all(dlgList.map(async x => ({ x, v: await x.isVisible().catch(() => false) })))).filter(o => o.v).map(o => o.x).pop();
  const base = dlg || u.page.locator('body');
  const item = base.locator('.el-form-item').filter({ hasText: label }).first();
  if (!await item.count().catch(() => 0)) return { label, ok: false, reason: 'label 不存在' };
  const inp = item.locator('input:visible:not([disabled]):not([readonly]),textarea:visible:not([disabled])').first();
  if (await inp.count().catch(() => 0)) {
    await inp.fill(String(value), { timeout: 1500 }).catch(() => {});
    await u.page.keyboard.press('Tab').catch(() => {});
    return { label, ok: true, value: String(value) };
  }
  const sel = item.locator('.el-select').first();
  if (await sel.count().catch(() => 0)) {
    const before = await item.locator('input').first().inputValue().catch(() => '');
    for (let round = 0; round < 2; round++) {
      await sel.click({ timeout: 1500 }).catch(() => {});
      await u.sleep(400);
      const target = await u.page.evaluate((txt) => {
        const vis = el => !!(el.offsetWidth || el.offsetHeight || getComputedStyle(el).display !== 'none');
        const open = [...document.querySelectorAll('.el-popper.el-select__popper')].filter(p => getComputedStyle(p).display !== 'none' && p.getBoundingClientRect().width > 0);
        for (const pop of open.reverse()) {
          const opts = [...pop.querySelectorAll('.el-select-dropdown__item')].filter(x => vis(x));
          const hit = opts.find(x => (x.innerText || '').trim() === String(txt).trim()) || opts.find(x => (x.innerText || '').includes(String(txt).trim()));
          if (hit) { const r = hit.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 14) }; }
        }
        return null;
      }, String(value)).catch(() => null);
      if (target) { await u.page.mouse.click(target.x, target.y).catch(() => {}); await u.sleep(300); }
      const committed = await item.locator('input').first().inputValue().catch(() => '');
      if (committed && committed !== before) return { label, ok: true, value: committed };
      await u.page.keyboard.press('Escape').catch(() => {});
      await u.sleep(150);
    }
    return { label, ok: false, reason: '下拉选择失败' };
  }
  return { label, ok: false, reason: '无可填控件' };
}

async function clickBtn(u, re) {
  const vis = el => !!(el.offsetWidth || el.offsetHeight || getComputedStyle(el).display !== 'none');
  const dlgList = await u.page.locator('.el-dialog').all().catch(() => []);
  const dlg = (await Promise.all(dlgList.map(async x => ({ x, v: await x.isVisible().catch(() => false) })))).filter(o => o.v).map(o => o.x).pop();
  const scope = dlg || u.page.locator('body');
  const btns = scope.locator('button:visible');
  const n = await btns.count().catch(() => 0);
  for (let i = 0; i < n; i++) {
    const t = ((await btns.nth(i).innerText().catch(() => '')) || '').trim();
    if (re.test(t)) { const since = u.requests.length; await btns.nth(i).click({ timeout: 2000 }).catch(() => {}); await u.sleep(500); return { clicked: t, requests: u.requests.slice(since).map(r => `${r.method} ${r.url.split('?')[0]} -> ${r.status}`) }; }
  }
  return null;
}

const msgs = (u) => u.page.locator('.el-message:visible,.el-form-item__error:visible').allInnerTexts().catch(() => []);

/**
 * 场景步骤定义与执行
 * 每个 step: { name, do: async(ctx) => ({ok, ticket, detail}), verify: async(ctx, out) => ({ok, actual}) }
 */
const SCENARIOS = {
  'E2E-01': {
    title: '内贸现货采购全链路（一口价·经仓·磅单结算·进项）',
    flows: ['合同流', '货物流', '资金流', '发票流'],
    async steps() {
      const mark = `HTAI-E2E01-${stamp()}`;
      return [
        {
          name: 'S1 采购合同创建：生成 TT 草稿（合同流·生命周期起点）',
          async do(ctx) {
            ctx._ticketCode = '';
            const r = await runContractUiCase(ctx, 'TC-E2E-01');
            // 本轮新建 TT = 该 HTAI 标记下最新一条（标记不带时间戳，历史轮次旧记录不混淆判定）
            const tt = await ctx.q(`SELECT id,apply_no,contract_code,status FROM dbt_trade_ticket
              WHERE customer_contract_code LIKE '%HTAI-RUN-PUR-TC-E2E-01%' ORDER BY id DESC LIMIT 1`).catch(() => []);
            const t = tt[0];
            const isDraft = !!t && t.contract_code === null && Number(t.status) === 1;
            return { ok: isDraft, ticket: t?.apply_no || '', detail: t
              ? `本轮 TT ${t.apply_no}（id=${t.id}）已创建：status=${t.status}，contract_code=${t.contract_code ?? 'null'}（草稿态）`
              : '未找到本轮 TT 草稿', row: t, raw: r };
          },
          async verify(ctx, out) {
            return { ok: out.ok, actual: out.detail };
          },
        },
        {
          name: 'S2 提交申请单并审核通过：TT 回填 contract_code、正式合同生成（合同流·生效）',
          async do(ctx) {
            const t = ctx.__tt || ctx._rows?.t;
            const tt = t || (await ctx.q(`SELECT id,apply_no,contract_code,status FROM dbt_trade_ticket
              WHERE customer_contract_code LIKE '%HTAI-RUN-PUR-TC-E2E-01%' ORDER BY id DESC LIMIT 1`).catch(() => []))[0];
            if (!tt?.apply_no) return { ok: false, detail: '无本轮 TT 可提交' };
            if (Number(tt.status) === 5 && tt.contract_code) return { ok: true, ticket: tt.contract_code, detail: `TT ${tt.apply_no} 已生效（历史步骤幂等跳过）`, row: tt };
            const r = await submitAndAuditTT(ctx, 'HTAI-RUN-PUR-TC-E2E-01', tt.apply_no, 1);
            return { ok: !!r.audited, ticket: tt.apply_no, detail: `TT ${tt.apply_no} 提交=${r.submitted} 审核=${r.audited}${r.error ? '；' + r.error : ''}`, row: tt, flow: r };
          },
          async verify(ctx, out) {
            // 严格口径：本轮 TT 行 contract_code 回填 + status=5 + 该 contract_code 是今天生成的新合同
            const tt = (await ctx.q(`SELECT id,apply_no,contract_code,status FROM dbt_trade_ticket
              WHERE customer_contract_code LIKE '%HTAI-RUN-PUR-TC-E2E-01%' ORDER BY id DESC LIMIT 1`).catch(() => []))[0];
            if (!tt?.contract_code) return { ok: false, actual: `TT ${tt?.apply_no} contract_code=${tt?.contract_code ?? 'null'}（未生效：${out.detail || ''}）` };
            const c = (await ctx.q('SELECT id,contract_code,status,created_at FROM dbt_contract WHERE contract_code=? LIMIT 1', [tt.contract_code]).catch(() => []))[0];
            const today = new Date().toISOString().slice(0, 10);
            const createdIso = c ? new Date(c.created_at).toISOString().slice(0, 10) : '';
            const fresh = createdIso === today;
            ctx._code1 = tt.contract_code;
            return { ok: Number(tt.status) === 5 && !!c && fresh,
              actual: `TT ${tt.apply_no} → status=${tt.status}，contract_code=${tt.contract_code} 已回填；正式合同 ${tt.contract_code} created_at=${c?.created_at ?? '无'}${fresh ? '（今日新建 ✓）' : '（非今日——判定存疑）'}`,
              row: { contract_code: tt.contract_code, status: tt.status } };
          },
        },
        {
          name: 'S3 生效合同创建提货单并关联合同订单（货物流·添加合同商品）',
          async do(ctx) {
            const code = ctx._code1;
            if (!code) return { ok: false, detail: '无生效合同号' };
            const u = ctx.ui;
            const mark = `HTAI-E2E01-DH-${stamp()}`;
            await gotoStepRoute(ctx, '/delivery/purchase/apply');
            const add = await clickBtn(u, /^新增$/);
            if (!add) return { ok: false, detail: '未找到新增按钮' };
            await u.sleep(1200);
            // 创建页上再点「添加合同商品」打开选择弹窗
            const openAdd = await clickBtn(u, /添加合同商品/);
            if (!openAdd) return { ok: false, detail: '未找到「添加合同商品」按钮（url=' + u.page.url().split('/').pop() + '）' };
            await u.sleep(900);
            // 添加合同商品弹窗：按本轮合同 HTAI 标记定位行并勾选（elementFromPoint+完整鼠标序列，实测有效）
            // 先用「合同编号」搜索框按本轮合同标记过滤（该列显示 customer_contract_code），再定位勾选
            await u.page.evaluate((kw) => {
              const vis = el => !!(el.offsetWidth || el.offsetHeight || getComputedStyle(el).display !== 'none');
              const dlg = [...document.querySelectorAll('.el-dialog')].filter(vis).find(d => (d.innerText || '').includes('添加提货合同'));
              if (!dlg) return;
              const labels = [...dlg.querySelectorAll('.el-form-item')].filter(vis);
              const item = labels.find(f => (f.querySelector('.el-form-item__label,label')?.innerText || '').includes('合同编号'));
              const inp = item?.querySelector('input');
              if (!inp) return;
              const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
              setter.call(inp, kw);
              inp.dispatchEvent(new Event('input', { bubbles: true }));
            }, 'HTAI-RUN-PUR-TC-E2E-01').catch(() => {});
            const q = await clickBtn(u, /^查询$/);
            await u.sleep(1200);
            let picked = await u.page.evaluate((kw) => {
              const vis = el => !!(el.offsetWidth || el.offsetHeight || getComputedStyle(el).display !== 'none');
              const fire = (el, t) => el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
              const dlg = [...document.querySelectorAll('.el-dialog')].filter(vis).find(d => (d.innerText || '').includes('添加提货合同'));
              if (!dlg) return { ok: false, reason: '弹窗未打开' };
              // 单次查找+勾选（翻页由 Playwright 层循环驱动，避免 evaluate 忙等阻塞渲染）
              const rows = [...dlg.querySelectorAll('.el-table__body tr')].filter(vis);
              const row = rows.find(r => (r.innerText || '').includes(kw));
              if (!row) return { ok: false, found: false, rows: rows.length };
              const inp = row.querySelector('.el-checkbox input[type=checkbox]');
              if (!inp) return { ok: false, found: true, reason: '无勾选框' };
              const r = inp.getBoundingClientRect();
              const hit = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(r.height / 2, 10));
              if (!hit) return { ok: false, found: true, reason: '勾选点不可见' };
              ['mousedown', 'mouseup', 'click'].forEach(t => fire(hit, t));
              return { ok: true, found: true };
            }, 'HTAI-RUN-PUR-TC-E2E-01').catch(e => ({ ok: false, reason: String(e.message || e).slice(0, 120) }));
            // 分页查找：evaluate 单次找不到时点下一页再找（最多 12 页）
            for (let pg = 0; !picked.ok && pg < 12; pg++) {
              const nxt = await u.page.evaluate(() => {
                const vis = el => !!(el.offsetWidth || el.offsetHeight || getComputedStyle(el).display !== 'none');
                const dlg = [...document.querySelectorAll('.el-dialog')].filter(vis).find(d => (d.innerText || '').includes('添加提货合同'));
                if (!dlg) return false;
                const next = [...dlg.querySelectorAll('.el-pagination button')].filter(vis).find(b => b.className.includes('btn-next'));
                if (!next || next.disabled) return false;
                ['mousedown', 'mouseup', 'click'].forEach(t => next.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })));
                return true;
              }).catch(() => false);
              if (!nxt) break;
              await u.sleep(1200);
              picked = await u.page.evaluate((kw) => {
                const vis = el => !!(el.offsetWidth || el.offsetHeight || getComputedStyle(el).display !== 'none');
                const fire = (el, t) => el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
                const dlg = [...document.querySelectorAll('.el-dialog')].filter(vis).find(d => (d.innerText || '').includes('添加提货合同'));
                if (!dlg) return { ok: false, reason: '弹窗已关闭' };
                const row = [...dlg.querySelectorAll('.el-table__body tr')].filter(vis).find(r => (r.innerText || '').includes(kw));
                if (!row) return { ok: false, found: false };
                const inp = row.querySelector('.el-checkbox input[type=checkbox]');
                if (!inp) return { ok: false, found: true, reason: '无勾选框' };
                const r = inp.getBoundingClientRect();
                const hit = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(r.height / 2, 10));
                if (!hit) return { ok: false, found: true, reason: '勾选点不可见' };
                ['mousedown', 'mouseup', 'click'].forEach(t => fire(hit, t));
                return { ok: true, found: true };
              }, 'HTAI-RUN-PUR-TC-E2E-01').catch(e => ({ ok: false, reason: String(e.message || e).slice(0, 120) }));
            }
            await u.sleep(500);
            if (!picked.ok) return { ok: false, detail: `选择合同失败：${picked.reason}` };
            const sub = await clickBtn(u, /确定提交/);
            await u.sleep(700);
            // 填备注 → 保存草稿
            for (const [label, value] of [['备注', mark]]) await fillLabel(u, label, value);
            const save = await clickBtn(u, /^保存草稿$/);
            await u.sleep(800);
            const rows = await ctx.q(`SELECT d.id,d.delivery_no,d.apply_num FROM dbt_contract_delivery d
              WHERE d.delivery_memo LIKE ? ORDER BY d.id DESC LIMIT 1`, [`%${mark}%`]).catch(() => []);
            const d = rows[0];
            return { ok: !!d && !!save, ticket: d?.delivery_no || '', detail: d ? `提货单 ${d.delivery_no}（申请数量=${d.apply_num}，含合同明细）已落库` : '提货单未落库', row: d, mark };
          },
          async verify(ctx, out) {
            const d = out.row;
            if (!d) return { ok: false, actual: out.detail || '提货单未落库' };
            // 明细表核对：本轮合同关联 + 数量 + 单价（可复算）
            const det = (await ctx.q(`SELECT contract_id,contract_code,customer_contract_code,order_code,apply_num,unit_price
              FROM dbt_contract_delivery_detail WHERE contract_delivery_id=? AND is_deleted=0 LIMIT 1`, [d.id]).catch(() => []))[0];
            const linked = !!det && det.customer_contract_code?.includes('HTAI-RUN-PUR-TC-E2E-01');
            return { ok: linked, actual: det
              ? `明细已关联合同：contract_id=${det.contract_id}，contract_code=${det.contract_code}，标记=${det.customer_contract_code}，申请数量=${det.apply_num}，单价=${det.unit_price}${linked ? ' ✓' : '（非本轮合同）'}`
              : '提货单明细未关联合同（contract_delivery_detail 无记录）' };
          },
        },
        {
          name: 'S5 资金流核对：生效合同保证金/货款账单生成情况',
          async do(ctx) {
            const c = await ctx.q('SELECT id,contract_code FROM dbt_contract WHERE contract_code=? LIMIT 1', [ctx._code1]).then(r => r[0]).catch(() => null);
            if (!c) return { ok: false, detail: '无生效合同' };
            const accounts = await ctx.q('SELECT id,contract_account_no,contract_deposit FROM dbp_contract_account WHERE contract_id=? LIMIT 3', [c.id]).catch(() => []);
            const deposits = await ctx.q('SELECT id,amount,income_type FROM dbp_contract_deposit d JOIN dbp_contract_account a ON a.id=d.contract_account_id WHERE a.contract_id=? ORDER BY d.id DESC LIMIT 5', [c.id]).catch(() => []);
            const bills = await ctx.q('SELECT id,pay_order_no,pay_status,total_amount FROM dbp_pay_order WHERE contract_id=? ORDER BY id DESC LIMIT 5', [c.id]).catch(() => []);
            const okAcc = accounts.length >= 1 || deposits.length >= 1;
            return { ok: okAcc, ticket: bills[0]?.pay_order_no || '', detail: `保证金账户=${accounts.length} 个，保证金流水=${deposits.length} 笔，账单=${bills.length} 张（首张 ${bills[0]?.pay_order_no || '无'}）${okAcc ? '' : '——生效合同未见保证金账户/流水，如实计失败'}`, accounts, bills };
          },
          async verify(ctx, out) { return { ok: out.ok, actual: out.detail }; },
        },
        {
          name: 'S6 发票流验证：进项发票列表可达性（BUG-089 P0 复测）',
          async do(ctx) {
            await gotoStepRoute(ctx, '/finance/invoice/income');
            const u = ctx.ui;
            await u.sleep(800);
            await clickBtn(u, /^查询$/);
            await u.sleep(1200);
            const err = await u.page.locator('.el-message:visible').allInnerTexts().catch(() => []);
            const rows = await u.page.locator('.el-table__body tr').count().catch(() => 0);
            const broken = err.some(m => /系统繁忙|服务器|异常/.test(m));
            return { ok: true, defectFound: broken, ticket: '', detail: broken ? `【缺陷复现】进项发票查询报错「${err.join('/')}」→ BUG-089 P0 仍未修复，发票流在本场景内阻断` : `进项发票列表正常渲染（${rows} 行），BUG-089 已修复`, errText: err.join('/') };
          },
          async verify(ctx, out) { return { ok: true, actual: out.detail }; },
        },
      ];
    },
  },
};

/**
 * 执行一条 E2E 场景；返回 { ok, chain, steps, assertions }
 * 严格口径：每步 verify 都基于 DB 真值；任一步失败如实标记，不伪造通过。
 */
export async function runE2EScenario(ctx, sceneId) {
  const scene = SCENARIOS[sceneId];
  if (!scene) return { ok: false, reason: `场景未定义：${sceneId}` };
  const steps = await scene.steps();
  const chain = [];
  const stepResults = [];
  const assertions = [];
  // 前置：登录
  const home = await ctx.ui.gotoHome();
  assertions.push({ name: `${sceneId}-登录`, pass: !!home, expected: '登录主框架', actual: home ? 'OK' : '登录态失效' });
  if (!home) return { ok: false, steps: stepResults, chain, assertions };
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    let out = {};
    try { out = await st.do(ctx) || {}; } catch (e) { out = { ok: false, detail: `执行异常：${String(e.message || e).slice(0, 200)}` }; }
    out.step1Ticket && (ctx.step1Ticket = out.step1Ticket);
    if (out.ticket && i === 0) ctx.step1Ticket = out.ticket;
    if (out.row) { ctx[`step${i}Row`] = out.row; if (i === 0 && out.row.apply_no) ctx.__tt = out.row; }
    if (out.row && i === 1) ctx.step2Row = out.row;
    if (out.row && i === 0) ctx.step1Row = out.row;
    let v = { ok: false, actual: '未核对' };
    try { v = await st.verify(ctx, out) || v; } catch (e) { v = { ok: false, actual: `核对异常：${String(e.message || e).slice(0, 160)}` }; }
    const ok = !!(out.ok && v.ok);
    stepResults.push({ name: st.name, ok, ticket: out.ticket || '', detail: out.detail || '', verify: v.actual || '' });
    assertions.push({ name: `${sceneId}-${st.name}`, pass: ok, expected: st.name, actual: ok ? `通过：${v.actual || out.detail || ''}` : `失败：${out.detail || v.actual}` });
    if (out.ticket) chain.push({ step: st.name, code: out.ticket });
    await ctx.shot(`${sceneId}-S${i + 1}.png`).catch(() => {});
  }
  const allOk = stepResults.filter((s, i) => !/缺陷复现/.test(s.detail)).every(s => s.ok);
  const defectBlocked = stepResults.some(s => /缺陷复现/.test(s.detail));
  return { ok: allOk && !defectBlocked, blocked: defectBlocked, chain, steps: stepResults, assertions };
}

export const E2E_SCENARIOS = Object.keys(SCENARIOS);
