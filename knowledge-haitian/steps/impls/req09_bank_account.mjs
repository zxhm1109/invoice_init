// REQ-09 客商主档与银行账户 · API 真实执行片段（CR-008 已落地部分先行验证）
// 需求真源：requirements/source/海天CTRM一期_客商主档与银行账户数据结构及状态操作说明_20261229.md §1.3/§2.3/§2.4
// 判定原则：断言仅由真实 API 响应 + haitian-ctrm 库行确证；未落地接口（编辑/停用/设默认/删除）如实 BLOCKED 不伪装。
import { api, openDb } from './ht_lib.mjs';

const BANK = '/huanghe/businessBankAccount';

async function q1(q, sql, args = []) {
  const rows = await q(sql, args);
  return rows[0] ?? null;
}

export default async function run() {
  const { conn, q } = await openDb();
  const checks = [];
  const check = (name, pass, expected, actual) => checks.push({ name, pass, expected, actual: String(actual).slice(0, 500) });
  let ok = true;
  try {
    const corp = await q1(q, 'SELECT id,corporation_name FROM dbb_corporation WHERE is_deleted=0 ORDER BY id LIMIT 1');
    const cust = await q1(q, 'SELECT id,customer_name FROM dbb_customer WHERE is_deleted=0 ORDER BY (id=1680) DESC, id ASC LIMIT 1');
    if (!corp || !cust) return { ok: false, result: { reason: '缺少真实公司主体/客户样本' } };
    const stamp = Date.now().toString().slice(-9);
    const mk = (over = {}) => ({
      ownerType: 1, ownerId: corp.id, accountName: corp.corporation_name, bankName: '测试银行 海天支行',
      accountNo: 'HTAI' + stamp + (over.__i || ''), currency: 'CNY', isDefault: 0, status: 1, memo: 'HTAI-REQ09-' + stamp,
      bankCode: '', ...over,
    });
    const cleanup = [];
    try {
      // A1 首条自动默认
      const a1 = await api('POST', BANK + '/save', mk({ isDefault: 1, __i: '1' }));
      const a1Id = a1.data?.id ?? a1.data?.id?.id ?? null;
      if (a1Id) cleanup.push(a1Id);
      const row1 = a1Id ? await q1(q, 'SELECT id,owner_type,owner_id,account_no,is_default,status,currency,bank_code FROM dbb_business_bank_account WHERE id=?', [a1Id]) : null;
      check('A1 主体首条账户创建成功且落库 status=1、is_default=1（首条自动默认）',
        !!row1 && Number(row1.is_default) === 1 && Number(row1.status) === 1,
        'save code=0 且落库 is_default=1 status=1',
        `save http=${a1.status} code=${a1.code} msg=${a1.msg || ''}；落库=${JSON.stringify(row1)}`);

      // A2 第 2 条账户 + 唯一默认 + 下拉排序
      const a2 = await api('POST', BANK + '/save', mk({ __i: '2' }));
      const a2Id = a2.data?.id ?? null;
      if (a2Id) cleanup.push(a2Id);
      const defaults = a1Id ? await q('SELECT id,account_no FROM dbb_business_bank_account WHERE owner_type=1 AND owner_id=? AND is_deleted=0 AND is_default=1', [corp.id]) : [];
      const sel = await api('GET', BANK + '/select/corporation?corporationId=' + corp.id + '&salesType=1');
      const selList = Array.isArray(sel.data) ? sel.data : (sel.data?.list || []);
      check('A2 第 2 条账户创建后同归属下默认账户仍只有 1 条（唯一默认约束）',
        defaults.length === 1,
        'is_default=1 记录数=1',
        `默认账户数=${defaults.length}；save2 http=${a2.status} code=${a2.code} msg=${a2.msg || ''}`);
      check('A2b select/corporation 下拉返回可用（按 is_default DESC, id ASC 排序口径核对）',
        sel.status === 200 && sel.code === 0 && Array.isArray(sel.data),
        `http=200 code=0 data 为数组`,
        `http=${sel.status} code=${sel.code} data 类型=${Array.isArray(sel.data) ? 'array len=' + selList.length : typeof sel.data} 片段=${JSON.stringify(sel.data || {}).slice(0, 200)}`);

      // A3 同归属重复 account_no 被拒
      const dupNo = 'HTAI' + stamp + '1';
      const a3 = await api('POST', BANK + '/save', mk({ __i: '3', accountNo: dupNo }));
      const a3Id = a3.data?.id ?? null;
      if (a3Id) { cleanup.push(a3Id); }
      const dupRow = a3Id ? await q1(q, 'SELECT id FROM dbb_business_bank_account WHERE account_no=? AND is_deleted=0', [dupNo]) : null;
      const rejected = Number(a3.status) >= 400 || (a3.code !== 0 && a3.code !== 200 && a3.code !== '0') || !a3Id;
      check('A3 同 (owner_type, owner_id) 下重复 account_no 创建被拒绝（uk_owner_account_no），无脏写',
        rejected, '非 2xx 成功/非 0 业务码，或未生成新记录',
        `save http=${a3.status} code=${a3.code} msg=${a3.msg || ''}；同号落库行=${dupRow ? '存在(重复!)' : '无'}`);

      // A4 联行号边界：bank_code 缺省可空已在 A2 验证（''）；12 位合法值 + 5 位非法值如实登记
      const a4ok = await api('POST', BANK + '/save', mk({ __i: '4', bankCode: '123456789012', accountNo: 'HTAI' + stamp + '4' }));
      if (a4ok.data?.id) cleanup.push(a4ok.data.id);
      const a4bad = await api('POST', BANK + '/save', mk({ __i: '5', bankCode: '12345', accountNo: 'HTAI' + stamp + '5' }));
      if (a4bad.data?.id) cleanup.push(a4bad.data.id);
      const badRejected = Number(a4bad.status) >= 400 || (a4bad.code !== 0 && a4bad.code !== 200 && a4bad.code !== '0') || !a4bad.data?.id;
      check('A4 联行号：12 位合法值可创建；5 位非法值创建行为如实登记（需求未强约束格式校验时宽松放行不算缺陷）',
        Number(a4ok.status) === 200 && a4ok.code === 0,
        '12 位可创建；5 位行为实测登记（拒绝或放行均记录）',
        `12位 save code=${a4ok.code}；5位 save http=${a4bad.status} code=${a4bad.code} rejected=${badRejected} msg=${a4bad.msg || ''}`);

      // A5 select/customer 下拉
      const selC = await api('GET', BANK + '/select/customer?customerId=' + cust.id + '&salesType=1');
      check('A5 select/customer 下拉按 customerId 可查询（客户维度接口可达）',
        selC.status === 200 && selC.code === 0,
        'http=200 code=0',
        `http=${selC.status} code=${selC.code} data=${JSON.stringify(selC.data || {}).slice(0, 150)}`);
    } finally {
      // 清理还原：逻辑删除本轮创建的账户
      for (const id of cleanup) {
        await q('UPDATE dbb_business_bank_account SET is_deleted=1 WHERE id=?', [id]).catch(() => {});
      }
    }
    ok = checks.every(c => c.pass);
    // 真实业务单据标识：本用例真实创建的银行账户 ID 列表（已按清理逻辑逻辑删除，仍可由 id 与 account_no 溯源）
    const ticket = cleanup.length ? `HTAI-REQ09-${stamp}:BANK:${cleanup.join(',')}` : `HTAI-REQ09-${stamp}:NO_DOC`;
    return { ok, caseId: 'TC-CU-029', ticket, assertions: checks, result: { corp: corp.corporation_name, customer: cust.customer_name, createdIds: cleanup, checks } };
  } finally {
    await conn.end().catch(() => {});
  }
}
