// UI 用例脚本库 · 共享执行底座
// 复用 tools/regression/ui_layer.mjs v2（openUi），不另造浏览器能力。
// 每条用例：真实浏览器写操作 + 网络留痕 + DB 真源测试单号 + 浏览器截图 + 逐断言落盘。
// 契约与 tools/report/evidence_gate.mjs 对齐：case_id / name / verdict / ticket / assertions / screenshot / shot_sha256。
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mysql from 'mysql2/promise';
import { openUi } from '../../regression/ui_layer.mjs';
import { dbOptions, apiBase, token } from '../../lib/config.mjs';

const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);
const endOfYear = () => new Date().getFullYear() + '-12-31';
const stamp = () => Date.now().toString(36).toUpperCase();

// 平台问题 #2：证据瘦身（统一在写盘层裁剪，不改执行器语义）
// 保留最近 60 条网络留痕 / 30 条 JS 异常；超长请求体/响应体截断到 1500 字符，
// 防止单用例 steps.json / page-facts.json 膨胀到数百 KB 推高报告与复盘 token。
const SLIM_KEYS = /^(requests|reqs|netErrors|responses|resps|network|logs)$/i;
const SLIM_TEXT = /^(postData|body|text|response|html|content|stack)$/i;
function slimEvidence(v, depth = 0) {
  if (depth > 8 || v === null || v === undefined) return v;
  if (Array.isArray(v)) {
    // 仅对网络留痕/异常日志等指定键做瘦身；严禁截断 manifest.cases / evidence_gate / assertions 等证据主数组
    return v.map(x => slimEvidence(x, depth + 1));
  }
  if (typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (SLIM_KEYS.test(k) && Array.isArray(val)) {
        const cap = /netErrors|logs/i.test(k) ? 30 : 60;
        out[k] = (val.length > cap ? val.slice(-cap) : val).map(x => slimEvidence(x, depth + 1));
      } else if (SLIM_TEXT.test(k) && typeof val === 'string' && val.length > 1500) {
        out[k] = val.slice(0, 1500) + `…[truncated ${val.length - 1500}]`;
      } else {
        out[k] = slimEvidence(val, depth + 1);
      }
    }
    return out;
  }
  return v;
}
const saveJson = (p, obj) => fs.writeFileSync(p, JSON.stringify(slimEvidence(obj), null, 2));

export class Suite {
  constructor({ name, out }) {
    this.name = name;
    this.runId = `${name}-${stamp()}`;
    this.out = out || path.join('reports', 'ui', this.runId);
    this.evDir = path.join(this.out, 'evidence');
    this.uiDir = path.join(this.out, 'ui');
    fs.mkdirSync(this.evDir, { recursive: true });
    fs.mkdirSync(this.uiDir, { recursive: true });
    this.cases = [];
    this.ui = null;
    this.db = null;
    this.api = apiBase();
    this.token = token();
  }

  async init() {
    this.db = await mysql.createConnection(dbOptions());
    this.q = async (sql, params) => (await this.db.query(sql, params))[0];
    const call = async (method, p, body) => {
      const r = await fetch(this.api + p, {
        method,
        headers: { token: this.token, 'Content-Type': 'application/json;charset=utf-8' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const t = await r.text();
      let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
      return { http: r.status, json: j };
    };
    this.post = (p, body) => call('POST', p, body);
    this.put = (p, body) => call('PUT', p, body);
    this.get = (p) => call('GET', p);
    return this;
  }

  async readyUi() {
    if (!this.ui) this.ui = await openUi();
    if (!await this.ui.gotoHome()) throw new Error('UI 登录态失效');
    return this.ui;
  }

  async runOne(def) {
    const rec = {
      case_id: def.id, name: def.name, layer: 'ui', feature: def.feature || '',
      module: def.module || '', executed: true, verdict: 'FAIL', assertions: [],
      ticket: null, screenshot: '', shot_sha256: '', shot_kind: 'browser',
      blocked: false, block_reason: '',
      started_at: new Date().toISOString(),
    };
    const ctx = {
      ui: await this.readyUi(),
      q: this.q, post: this.post, put: this.put, get: this.get,
      suite: this,
      code: `QA-CORE-${def.id}-${stamp()}`,
      today: today(), endOfYear: endOfYear(),
      assert: (name, cond, expected, actual) => {
        rec.assertions.push({ name, pass: !!cond, expected: String(expected ?? ''), actual: String(actual ?? '') });
      },
      ticket: (code, kind, id, label) => {
        if (code) rec.ticket = { code: String(code), kind: kind || '', system: 'CTRM', id: id ?? null, label: label || String(code) };
      },
      block: (reason) => { rec.blocked = true; rec.block_reason = String(reason); },
      save: (name, obj) => saveJson(path.join(this.out, name), obj),
      shot: (name) => this.ui.shot(name, this.out),
    };
    const reqsStart = ctx.ui.requests.length;
    const netErrorsStart = ctx.ui.netErrors.length;
    try {
      await def.run(ctx);
    } catch (e) {
      rec.assertions.push({ name: `${def.id} 执行异常`, pass: false, expected: '无异常', actual: String(e.message || e).slice(0, 1600) });
      await ctx.ui.snapshot(def.id + '-error', this.out).catch(() => {});
    }
    rec.requests = ctx.ui.requests.slice(reqsStart).map(r => ({ method: r.method, url: r.url, postData: (r.postData || '').slice(0, 3000), status: r.status }));
    rec.netErrors = ctx.ui.netErrors.slice(netErrorsStart);
    rec.finished_at = new Date().toISOString();
    rec.verdict = rec.blocked ? 'BLOCKED' : (rec.assertions.length && rec.assertions.every(a => a.pass) ? 'PASS' : 'FAIL');
    rec.executed = rec.verdict !== 'BLOCKED';
    // 真实浏览器截图（每条用例必备，与测试单号一起作为证据门禁）；
    // 若执行器已在自身终态主动截取 ${def.id}.png（保留用例专属页面状态），则不覆盖。
    const shotName = `${def.id}.png`;
    const shotAbs = path.join(this.uiDir, shotName);
    if (!fs.existsSync(shotAbs)) await ctx.ui.shot(shotName, this.out);
    if (fs.existsSync(shotAbs)) {
      rec.screenshot = `ui/${shotName}`;
      rec.shot_sha256 = sha256File(shotAbs);
    }
    rec.assertions_sha256 = crypto.createHash('sha256').update(JSON.stringify(rec.assertions)).digest('hex');
    // 证据单号硬约束（2026-12-29 用户反馈整改）：
    // 未创建或未能确证真实业务单据时，严禁生成 REQ:<hash>:<caseId> 这类形似单号的伪编号；
    // 明确置 ticket='' 并独立给出 evidenceRef（证据编号，非业务单号），
    // 由 AITF R05 机检强制拦截「无真实业务单号却判 PASS」的假绿。
    if (!rec.ticket || !rec.ticket.code) {
      const fp = crypto.createHash('sha256').update(`${def.id}|${rec.assertions_sha256}|${rec.screenshot}|${rec.block_reason}`).digest('hex').slice(0, 12);
      rec.ticket = { code: '', kind: '无业务单据', system: 'CTRM', id: null, label: rec.block_reason || '本用例未创建或未确证业务单据' };
      rec.evidenceRef = `EVIDENCE:${fp}:${def.id}`;
      rec.evidenceKind = 'no-business-document';
    } else {
      rec.evidenceKind = 'business-document';
    }
    saveJson(path.join(this.evDir, `${def.id}.json`), rec);
    this.cases.push(rec);
    const bad = rec.assertions.filter(a => !a.pass);
    console.log(`${rec.verdict} ${def.id} ${def.name} | 断言 ${rec.assertions.length - bad.length}/${rec.assertions.length} | 业务单号 ${rec.ticket?.code || '无（' + (rec.evidenceRef || '无证据编号') + '）'} | ${bad.length ? bad.map(b => b.name).join('; ') : 'OK'}`);
    return rec;
  }

  async runAll(defs, only = '', opts = {}) {
    const picked = only ? defs.filter(d => only.split(',').includes(d.id) || only.split(',').includes(d.feature)) : defs;
    if (!picked.length) throw new Error('未选中任何 UI 用例: ' + only);
    await this.init();
    try {
      // 断点续跑：同目录 evidence/<caseId>.json 已完整落盘（含断言/截图/SHA256/单号/时间戳）的用例直接沿用，
      // 仅执行未完成的用例；严禁跨轮次/跨目录复用，保证证据链与轮次严格绑定。
      if (opts.resume) {
        const done = new Map();
        for (const d of picked) {
          const p = path.join(this.evDir, `${d.id}.json`);
          if (!fs.existsSync(p)) continue;
          try {
            const rec = JSON.parse(fs.readFileSync(p, 'utf8'));
            if (rec?.case_id === d.id && rec.started_at && rec.finished_at && Array.isArray(rec.assertions)) {
              done.set(d.id, rec);
            }
          } catch { /* 记录损坏则重跑该用例 */ }
        }
        console.log(`[resume] 沿用已完成真实证据 ${done.size}/${picked.length} 条，仅执行剩余 ${picked.length - done.size} 条`);
        for (const d of picked) {
          if (done.has(d.id)) this.cases.push(done.get(d.id));
          else await this.runOne(d);
        }
      } else {
        for (const def of picked) await this.runOne(def);
      }
    } finally {
      if (this.ui) await this.ui.close();
      if (this.db) await this.db.end();
    }
    return this.finish();
  }

  finish() {
    const pass = this.cases.filter(c => c.verdict === 'PASS').length;
    const fail = this.cases.filter(c => c.verdict === 'FAIL').length;
    const blocked = this.cases.filter(c => c.verdict === 'BLOCKED').length;
    const report = {
      run_id: this.runId, suite: this.name, generated_at: new Date().toISOString(),
      total: this.cases.length, pass, fail, blocked,
      verdict: fail ? 'FAIL' : (blocked ? 'INCOMPLETE' : 'PASS'),
      evidence_gate: this.cases.map(c => ({
        case_id: c.case_id, verdict: c.verdict,
        ticket: c.ticket?.code || '', evidenceRef: c.evidenceRef || '',
        evidenceKind: c.evidenceKind || (c.ticket?.code ? 'business-document' : 'no-business-document'),
        screenshot: c.screenshot || '',
        shot_kind: c.shot_kind, shot_sha256: c.shot_sha256,
        verified: !!(c.ticket?.code && c.screenshot && fs.existsSync(path.join(this.out, c.screenshot))),
      })),
      cases: this.cases,
    };
    saveJson(path.join(this.out, 'manifest.json'), report);
    const md = [
      `# UI 用例脚本库执行报告 · ${this.name}`,
      '',
      `- 运行编号：${report.run_id}`,
      `- 结论：**${report.verdict}** · ${pass}/${report.total} PASS · ${fail} FAIL · ${blocked} BLOCKED`,
      '- 证据契约：逐用例真实浏览器截图 + DB 真源测试单号 + 网络留痕',
      '',
      '| 用例 | 名称 | 结论 | 断言 | 测试单号 | 截图 |',
      '|---|---|---|---|---|---|',
      ...this.cases.map(c => `| ${c.case_id} | ${c.name} | ${c.verdict} | ${c.assertions.filter(a => a.pass).length}/${c.assertions.length} | ${c.ticket?.code || '—'} | ${c.screenshot || '—'} |`),
      '',
    ].join('\n');
    fs.writeFileSync(path.join(this.out, 'UI执行报告.md'), md);
    console.log(`\n汇总: ${report.verdict} ${pass}/${report.total} · 证据目录: ${this.out}`);
    return report;
  }
}

// ---- 语义表单助手（按 label 定位，不硬编码全局 input 序号）----

export const dlg = (u) => u.page.locator('.el-dialog:visible').last();

export async function formField(u, label, root) {
  let base = root;
  if (!base) {
    const vis = u.page.locator('.el-dialog:visible');
    base = await vis.count() ? vis.last() : u.page.locator('body');
  }
  return base.locator('.el-form-item').filter({ has: u.page.locator('.el-form-item__label', { hasText: label }) }).first();
}

export async function formValue(u, label, root) {
  const f = await formField(u, label, root);
  return (await f.locator('input,textarea').first().inputValue().catch(() => '')) || '';
}

export async function formFill(u, label, value, root) {
  const f = await formField(u, label, root);
  await f.locator('input,textarea').first().fill(String(value));
}

export async function formSelect(u, label, optionText, root) {
  const f = await formField(u, label, root);
  await f.locator('.el-select').first().click();
  await u.sleep(300);
  const hit = u.page.locator('.el-select-dropdown__item:visible').filter({ hasText: optionText }).first();
  if (await hit.count() === 0) throw new Error(`下拉「${label}」无选项「${optionText}」`);
  await hit.click();
  await u.sleep(300);
}

export async function formRange(u, label, start, end, root) {
  const inputs = (await formField(u, label, root)).locator('input.el-range-input');
  await inputs.nth(0).fill(start);
  await inputs.nth(1).fill(end);
  await inputs.nth(1).press('Tab');
  await u.sleep(250);
}

/**
 * 语义定位「合同商品行」：商品行的 select 不在 .el-form-item 内，
 * 取第一个不在 .el-form-item 内的可见 .el-select，向上找到包含完整商品输入的最近祖先并标记。
 * 返回行内 { inputs, selects } 定位器，避免依赖弹窗全局 input 序号。
 */
export async function goodsRow(u) {
  const marked = await u.page.evaluate(() => {
    document.querySelectorAll('[data-ui-goods-row]').forEach(e => e.removeAttribute('data-ui-goods-row'));
    const dlgEl = [...document.querySelectorAll('.el-dialog')].filter(d => d.offsetParent).pop();
    if (!dlgEl) return false;
    const selects = [...dlgEl.querySelectorAll('.el-select')].filter(s => s.offsetParent && !s.closest('.el-form-item'));
    const first = selects[0];
    if (!first) return false;
    let node = first;
    while (node && node !== dlgEl) {
      const n = node.querySelectorAll('input.el-input__inner').length;
      if (n >= 6) { node.setAttribute('data-ui-goods-row', '1'); return true; }
      node = node.parentElement;
    }
    return false;
  });
  if (!marked) throw new Error('未定位到合同商品行');
  const root = u.page.locator('[data-ui-goods-row="1"]');
  return {
    root,
    inputs: root.locator('input.el-input__inner'),
    selects: root.locator('.el-select'),
    // 行内 input 顺序：0 商品名称 1 期货合约 2 基差价符号 3 基差价 4 单价 5 暂定价 6 数量
    name: root.locator('input.el-input__inner').nth(0),
    future: root.locator('input.el-input__inner').nth(1),
    diffSign: root.locator('input.el-input__inner').nth(2),
    diffValue: root.locator('input.el-input__inner').nth(3),
    unitPrice: root.locator('input.el-input__inner').nth(4),
    tempPrice: root.locator('input.el-input__inner').nth(5),
    num: root.locator('input.el-input__inner').nth(6),
  };
}

/**
 * 按表头列语义定位合同商品行控件（不受列显隐/全局 input 序号影响）：
 * 用 th 的 left 坐标与行内 input 的 left 对齐，给每个控件打 data-ui-goods-input="<列名>:<类型>"。
 * 例：[data-ui-goods-input="单价:input"]、[data-ui-goods-input="数量:input"]、[data-ui-goods-input="商品名称:select"]。
 */
export async function goodsControls(u) {
  return await u.page.evaluate(() => {
    document.querySelectorAll('[data-ui-goods-input]').forEach(e => e.removeAttribute('data-ui-goods-input'));
    const d = [...document.querySelectorAll('.el-dialog')].filter(x => x.offsetParent).pop();
    if (!d) return { error: '无可见弹窗' };
    const ths = [...d.querySelectorAll('th')].filter(x => x.offsetParent && (x.innerText || '').trim())
      .map(x => ({ text: (x.innerText || '').trim(), left: Math.round(x.getBoundingClientRect().left) }))
      .sort((a, b) => a.left - b.left);
    const cols = ths.map((t, i) => ({ ...t, right: i + 1 < ths.length ? ths[i + 1].left : t.left + 300 }));
    const anchor = [...d.querySelectorAll('.el-select')].find(s => s.offsetParent && !s.closest('.el-form-item'));
    if (!anchor || !cols.length) return { error: '商品行或表头未找到', ths };
    const rowTop = Math.round(anchor.getBoundingClientRect().top);
    const inputs = [...d.querySelectorAll('input.el-input__inner')]
      .filter(x => x.offsetParent && Math.abs(Math.round(x.getBoundingClientRect().top) - rowTop) < 25);
    const map = {};
    for (const inp of inputs) {
      const left = Math.round(inp.getBoundingClientRect().left);
      const col = cols.find(c => left >= c.left - 5 && left < c.right - 5);
      if (!col) continue;
      const isSelect = !!inp.closest('.el-select');
      const key = col.text === '基差价'
        ? (isSelect ? (inp.value === '+' || inp.value === '-' ? '基差价:符号' : '基差价:期货') : '基差价:值')
        : col.text + (isSelect ? ':select' : ':input');
      inp.setAttribute('data-ui-goods-input', key);
      map[key] = (map[key] || 0) + 1;
    }
    return { ths, rowTop, inputs: inputs.length, map };
  });
}

export const goodsInput = (u, key) => u.page.locator(`[data-ui-goods-input="${key}"]`).first();

/** 真实键盘键入：兼容 Element Plus el-input-number 标 aria-disabled=true 但可输入的控件 */
export async function typeInto(u, locator, value) {
  await locator.click({ force: true });
  await u.page.keyboard.press('Control+A');
  await u.page.keyboard.type(String(value));
}

/** 取模板主数据（与回归 A1 同口径，避免臆造） */
export async function templateMaster(q) {
  const tt = (await q('SELECT * FROM dbt_trade_ticket WHERE id=1454'))[0];
  const det = (await q('SELECT * FROM dbt_tt_detail WHERE apply_id=1454'))[0];
  const goods = (await q('SELECT * FROM dbb_goods WHERE id=282'))[0];
  const cust = (await q('SELECT * FROM dbb_customer WHERE id=1680'))[0];
  const bl = (await q('SELECT * FROM dbb_customer_business WHERE customer_id=1680 AND is_deleted=0 LIMIT 1'))[0];
  if (!tt || !det || !goods || !cust || !bl) throw new Error('模板主数据缺失');
  return { tt, det, goods, cust, bl, ratio: Number(bl.contract_deposit_ratio) };
}

// ============================================================================
// 可复用业务片段（业务动作级，只调底座能力，不含用例专属断言口径）
// ============================================================================

/**
 * 合同生效片段：UI 提交后 TT.status=2 / 协议.status=1（待出具），
 * 按源码 ProtocolService.updateProtocol → takeEffectTradeTicket 链路出具协议（不出具附件：protocalIssue=1），
 * 协议状态→4 后自动触发 TT/合同生效、合同账户与保证金支付单生成。
 * 采购一口价生效时还会自动触发 PurchaseToSalesGenService 生成关联销售合同。
 */
export async function effectiveByProtocol(ctx, ttId, tag, expectDeposit) {
  const { q, put, assert, save } = ctx;
  const pro = (await q('SELECT id,apply_id,status,contract_id FROM dbt_protocol WHERE apply_id=? ORDER BY id DESC LIMIT 1', [ttId]))[0];
  assert(`${tag}-E1 协议待出具`, !!pro && Number(pro.status) === 1, 'status=1（待出具）', JSON.stringify(pro));
  if (!pro) return null;
  const r = await put('/huanghe/protocol/update', {
    id: pro.id, applyId: ttId, applyType: 1, protocalIssue: 1, status: 4, fileList: [],
  });
  save(`${tag}-protocol-issue.json`, r);
  assert(`${tag}-E2 协议出具成功`, r.http === 200 && [0, 200].includes(Number(r.json?.code)),
    'http=200 code=0', `http=${r.http} code=${r.json?.code} msg=${r.json?.message || r.json?.msg || ''}`);
  const pro2 = (await q('SELECT status FROM dbt_protocol WHERE id=?', [pro.id]))[0];
  const tt = (await q('SELECT id,status,approve_status,contract_id FROM dbt_trade_ticket WHERE id=?', [ttId]))[0];
  const c = (await q('SELECT id,contract_code,status,deposit_rate,deposit_amount,sales_type,contract_type,contract_num,relation_contract_id,relation_code FROM dbt_contract WHERE id=?', [pro.contract_id]))[0];
  assert(`${tag}-E3 协议已生效(4)`, pro2 && Number(pro2.status) === 4, 'status=4', 'status=' + (pro2 || {}).status);
  assert(`${tag}-E4 TT/合同生效(5)`, tt && Number(tt.status) === 5 && c && Number(c.status) === 5,
    'TT.status=5 合同.status=5', `TT=${(tt || {}).status} 合同=${(c || {}).status}`);
  const dep = (await q('SELECT id,total_amount,ref_biz_type FROM dbp_pay_order WHERE contract_id=? AND ref_biz_type=1 ORDER BY id DESC LIMIT 1', [pro.contract_id]))[0];
  if (Number(c?.deposit_amount) > 0) {
    assert(`${tag}-E5 生效自动生成保证金支付单`, !!dep && Number(dep.total_amount) === Number(c.deposit_amount),
      `total_amount=${c.deposit_amount}`, JSON.stringify(dep));
  }
  return c;
}

/** 关联销售合同断言片段（采购合同生效/点价后由 PurchaseToSalesGenService 自动生成） */
export async function assertSalesMirror(ctx, purchaseContractId, tag, expectedNum) {
  const { q, assert, save } = ctx;
  const buy = (await q('SELECT id,contract_code,status,contract_num,relation_contract_id,relation_code FROM dbt_contract WHERE id=?', [purchaseContractId]))[0];
  const mir = (await q('SELECT id,contract_code,status,sales_type,contract_num,relation_contract_id,relation_code FROM dbt_contract WHERE relation_contract_id=? AND sales_type=2 AND is_deleted=0 ORDER BY id DESC LIMIT 1', [purchaseContractId]))[0];
  save(`${tag}-sales-mirror.json`, { buy, mir });
  assert(`${tag}-M1 关联销售合同自动生成`, !!mir && Number(mir.sales_type) === 2 && Number(mir.status) === 5,
    'sales_type=2 status=5 且 relation_contract_id 指向采购合同', JSON.stringify(mir));
  assert(`${tag}-M2 采销合同双向互指`, !!mir && Number(mir.relation_contract_id) === Number(purchaseContractId) &&
    Number((buy || {}).relation_contract_id) === Number(mir.id) && String(mir.relation_code) === String(buy.contract_code),
    `采购.relation_contract_id=${mir?.id} 销售.relation_contract_id=${purchaseContractId} relation_code=${buy?.contract_code}`,
    `采购.relation_contract_id=${buy?.relation_contract_id} 销售.relation_contract_id=${mir?.relation_contract_id} 销售.relation_code=${mir?.relation_code}`);
  const wantNum = expectedNum ?? Number(buy?.contract_num);
  assert(`${tag}-M3 销售镜像数量跟随`, !!mir && Number(mir.contract_num) === Number(wantNum),
    `contract_num=${wantNum}`, 'contract_num=' + (mir || {}).contract_num);
  return mir;
}

/**
 * 基差合同点价片段（回归 B2 同口径）：trade/save → trade/deal → trade/commitDistributeNew
 * 点价分配自动生成 applyType=4 的新一口价采购 TT/合同并自动生效，进而触发关联销售合同生成。
 */
export async function pointPrice(ctx, contractId, num, tag) {
  const { q, post, assert, save } = ctx;
  const m = await templateMaster(q);
  const DEAL = 3000, TEMP = 2000, DIFF = 21, DOMAIN = 'M2705';
  const s = await post('/huanghe/trade/save', {
    salesType: 1, tradeType: 3, categoryId: m.tt.category_id, categoryName: m.tt.category_name,
    contractId, domainCode: DOMAIN, transferDomainCode: '',
    applyNum: num, applyPrice: String(DEAL), confirmPriceType: 1, requestCount: 1,
    status: 2, memo: `QA-CORE-UI-POINT-${tag}`,
  });
  save(`${tag}-point-save.json`, s);
  assert(`${tag}-P1 点价申请成功`, s.http === 200 && [0, 200].includes(Number(s.json?.code)),
    'http=200 code=0', `http=${s.http} code=${s.json?.code} msg=${s.json?.message || s.json?.msg || ''}`);
  const tradeId = s.json?.data?.id;
  if (!tradeId) return null;
  const d = await post('/huanghe/trade/deal', { tradeId, tradeType: 3, dealCount: num, dealNum: 1, dealAverPrice: DEAL });
  save(`${tag}-point-deal.json`, d);
  assert(`${tag}-P2 点价成交成功`, d.http === 200 && [0, 200].includes(Number(d.json?.code)),
    'http=200 code=0', `http=${d.http} code=${d.json?.code} msg=${d.json?.message || d.json?.msg || ''}`);
  const tg = (await q('SELECT id,contract_order_id FROM dbt_trade_goods WHERE trade_id=? LIMIT 1', [tradeId]))[0];
  const c = await post('/huanghe/trade/commitDistributeNew', {
    tradeId,
    tradeGoodsEntityList: [{
      id: tg.id, tradeId, contractId, contractOrderId: Number(tg.contract_order_id),
      goodsId: m.goods.id, goodsName: m.goods.goods_name, categoryId: m.goods.category_id, categoryName: m.tt.category_name,
      applyNum: num, allocNum: num, dealAverPrice: DEAL, tempPrice: TEMP,
      baseDiffPrice: DIFF, domainCode: DOMAIN, prepaymentTransferAmount: 0,
    }],
  });
  save(`${tag}-point-distribute.json`, c);
  assert(`${tag}-P3 点价分配成功`, c.http === 200 && [0, 200].includes(Number(c.json?.code)),
    'http=200 code=0', `http=${c.http} code=${c.json?.code} msg=${c.json?.message || c.json?.msg || ''}`);
  const newTT = (await q('SELECT id,contract_id,status,apply_type,contract_num FROM dbt_trade_ticket WHERE trade_id=? AND apply_type=4 ORDER BY id DESC LIMIT 1', [tradeId]))[0];
  const nc = newTT?.contract_id
    ? (await q('SELECT id,contract_code,status,contract_type,sales_type,contract_num,relation_contract_id FROM dbt_contract WHERE id=?', [newTT.contract_id]))[0]
    : null;
  assert(`${tag}-P4 生成点价新一口价合同并生效`, !!newTT && Number(newTT.status) === 5 && !!nc &&
    Number(nc.contract_type) === 1 && Number(nc.status) === 5 && Number(nc.contract_num) === Number(num),
    `TT.apply_type=4 status=5 合同.type=1 status=5 num=${num}`, JSON.stringify({ newTT, nc }));
  return nc;
}

/** UI 真实确认提货（提货 tab → 采购提货单 → 按 deliveryNo 过滤 → 行菜单「提货」→ 弹窗确定） */
export async function confirmDeliveryByUi(u, deliveryNo, out) {
  if (!await u.gotoHome()) throw new Error('UI 登录态失效');
  await u.nav('提货', '/delivery/purchase/apply');
  const listOk = await u.waitText(/提货单ID|提货总量/, 20000);
  if (!listOk) throw new Error('未进入采购提货单列表; url=' + u.page.url());
  await u.filter('deliveryNo', String(deliveryNo));
  const rw = u.row(String(deliveryNo));
  if (await rw.count() === 0) throw new Error('UI 搜索未命中提货单行: ' + deliveryNo);
  await u.shot(`confirm-${deliveryNo}-row.png`, out);
  const menus = await u.openRowMenu(rw);
  if (!menus.includes('提货')) throw new Error('行菜单无「提货」: ' + JSON.stringify(menus));
  if (!await u.clickMenuItem('提货')) throw new Error('点击「提货」菜单失败');
  const boxShown = await u.waitText(/您确认要对当前提货单进行提货吗/, 8000);
  if (!boxShown) throw new Error('确认弹窗未出现');
  await u.confirmBox();
  const res = await u.waitText(/提货成功|提货失败/, 20000);
  await u.shot(`confirm-${deliveryNo}-after.png`, out);
  if (!/提货成功/.test(res || '')) throw new Error('UI 提货确认未成功: ' + (res || '无提示'));
  await u.sleep(1500);
  return true;
}
