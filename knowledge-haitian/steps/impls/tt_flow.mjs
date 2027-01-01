// 海天合同模块 · TT 草稿/提交/审批（含无 OA 降级）片段库（按 args.mode 分发）
// 覆盖 KB 用例：TC-CT-013/016/017/019/022/023/024
import { api, openDb, baseTT, mkGoods, createEffectiveContract } from './ht_lib.mjs';

export default async function run(ctx, args = {}) {
  const mode = args.mode || 'commit-oa';
  const { conn, q } = await openDb();
  const save = body => api('POST', '/huanghe/tradeTicket/save', body);
  const drop = async id => { if (id) { try { await api('DELETE', '/huanghe/tradeTicket/delete?id=' + id); } catch {} } };
  const ttOf = id => q('SELECT id,apply_no,apply_type,status,approve_status,contract_id,contract_code,source_contract_id,oa_request_id,is_deleted FROM dbt_trade_ticket WHERE id=?', [id]).then(r => r[0] || null);
  try {
    // ---------- TC-CT-013 草稿 TT：不生成合同 / 编辑 / 删除 ----------
    if (mode === 'draft-crud') {
      const payload = baseTT({ memo: 'HTAI-DRAFTCRUD-' + Date.now() });
      const s = await save(payload);
      const id = s.data?.id;
      if (!id) return { ok: false, result: { reason: 'save 未返回 TT id', resp: s } };
      const afterSave = await ttOf(id);
      const ctAfterSave = afterSave.contract_id ? Number((await q('SELECT COUNT(*) n FROM dbt_contract WHERE id=?', [afterSave.contract_id]))[0].n) : 0;

      // 按前端 tradeTicketUpdate 真实契约：ttDetailUpdDTO.id 必须为 dbt_tt_detail 主键，
      // 且必须携带 ttGoodsUpdDTOList（TtAddService.updateTradeTicket 取首项 domainCode）
      const detail = await api('GET', '/huanghe/tradeTicket/getById?id=' + id);
      const td = detail.data?.tradeTicket || {};
      const up = await api('PUT', '/huanghe/tradeTicket/update', {
        ...td, ...payload, id,
        contractNum: 60, applyNum: 60,
        ttDetailUpdDTO: { ...(td.ttDetailEntity || {}), ...(payload.ttDetailAddDTO || {}), id: td.ttDetailEntity?.id || id },
        ttGoodsUpdDTOList: [mkGoods({ num: 60, allocNum: 60, id: td.ttGoodsEntityList?.[0]?.id })],
      });
      const afterUpd = await ttOf(id);
      const goodsAfterUpd = (await q('SELECT num FROM dbt_tt_goods WHERE apply_id=?', [id]))[0] || {};

      const del = await api('DELETE', '/huanghe/tradeTicket/delete?id=' + id);
      const afterDel = await ttOf(id);
      const actual = {
        ttId: id,
        afterSave: { status: String(afterSave.status), contractId: afterSave.contract_id, contractCount: ctAfterSave },
        update: { respCode: up.code, respMsg: up.msg, ttStatus: String(afterUpd.status), contractId: afterUpd.contract_id, goodsNum: goodsAfterUpd.num ?? null },
        del: { respCode: del.code, respMsg: del.msg, rowAfter: afterDel ? { isDeleted: afterDel.is_deleted, status: String(afterDel.status) } : null },
      };
      const ok = s.code === 0
        && actual.afterSave.status === '1' && actual.afterSave.contractId === null && ctAfterSave === 0
        && up.code === 0 && actual.update.contractId === null && Number(actual.update.goodsNum) === 60
        && del.code === 0 && (!afterDel || Number(afterDel.is_deleted) === 1);
      return { ok, defect: !ok, result: { expect: '草稿保存 status=1 且不生成合同；编辑后仍无合同且明细数量=60；删除后 is_deleted=1', actual } };
    }

    // ---------- TC-CT-016 草稿 TT 提交触发 OA ----------
    if (mode === 'commit-oa') {
      const s = await save(baseTT({ memo: 'HTAI-COMMITOA-' + Date.now() }));
      const id = s.data?.id;
      if (!id) return { ok: false, result: { reason: 'save 未返回 TT id', resp: s } };
      const c = await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
      const tt = await ttOf(id);
      const ct = tt?.contract_id ? (await q('SELECT id,contract_code,status FROM dbt_contract WHERE id=?', [tt.contract_id]))[0] : null;
      const actual = { ttId: id, commitCode: c.code, commitMsg: c.msg, ttStatus: String(tt?.status), contractId: tt?.contract_id, contractStatus: ct ? String(ct.status) : null, oaRequestId: tt?.oa_request_id || null, approveStatus: tt?.approve_status || null };
      const ok = c.code === 0 && actual.ttStatus === '2' && !!ct && actual.contractStatus === '1' && !!actual.oaRequestId;
      return { ok, defect: !ok, result: { expect: 'commit 后 TT=2（待出具/审批中）、生成待生效合同(status=1)并记录 OA 请求号', actual } };
    }

    // ---------- TC-CT-023 OA 关闭环境提交 TT：不推 OA，生成待生效合同 ----------
    if (mode === 'oa-off-commit') {
      const s = await save(baseTT({ memo: 'HTAI-OAOFF-' + Date.now() }));
      const id = s.data?.id;
      if (!id) return { ok: false, result: { reason: 'save 未返回 TT id', resp: s } };
      const c = await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
      const tt = await ttOf(id);
      const ct = tt?.contract_id ? (await q('SELECT id,contract_code,status,contract_type FROM dbt_contract WHERE id=?', [tt.contract_id]))[0] : null;
      const oa = tt?.oa_request_id || null;
      const actual = { ttId: id, commitCode: c.code, commitMsg: c.msg, ttStatus: String(tt?.status), contractId: tt?.contract_id, contractStatus: ct ? String(ct.status) : null, oaRequestId: oa, degrade: oa === null || /^MOCK-OA/i.test(oa) };
      const ok = c.code === 0 && actual.ttStatus === '2' && !!ct && actual.contractStatus === '1' && actual.degrade;
      return { ok, defect: !ok, result: { expect: 'commit 后 TT=2、生成待生效合同(status=1)、OA 不推真实审批（oa_request_id 为空或 MOCK 降级号）', actual } };
    }

    // ---------- TC-CT-024 / TC-CT-020 无 OA 降级：页面审批通过 → TT 与合同生效 ----------
    if (mode === 'oa-off-examine') {
      const s = await save(baseTT({ memo: 'HTAI-OAEXAM-' + Date.now() }));
      const id = s.data?.id;
      if (!id) return { ok: false, result: { reason: 'save 未返回 TT id', resp: s } };
      await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
      const beforeEx = await ttOf(id);
      const e = await api('POST', '/huanghe/tradeTicket/examine', { examineId: id, examineStatus: 1, examineContext: 'AITF 无OA页面审核通过' });
      const tt = await ttOf(id);
      const ct = tt?.contract_id ? (await q('SELECT id,contract_code,status FROM dbt_contract WHERE id=?', [tt.contract_id]))[0] : null;
      const acc = tt?.contract_id ? Number((await q('SELECT COUNT(*) n FROM dbp_contract_account WHERE contract_id=?', [tt.contract_id]))[0].n) : 0;
      const pay = tt?.contract_id ? await q('SELECT id,pay_order_no,total_amount FROM dbp_pay_order WHERE contract_id=?', [tt.contract_id]) : [];
      const actual = {
        ttId: id, examineCode: e.code, examineMsg: e.msg,
        beforeExamine: { ttStatus: String(beforeEx?.status), contractStatus: ct ? null : 'unknown' },
        ttStatus: String(tt?.status), approveStatus: tt?.approve_status || null,
        contractId: tt?.contract_id, contractStatus: ct ? String(ct.status) : null,
        contractAccountCount: acc, payOrderCount: pay.length, payOrders: pay.map(p => ({ id: p.id, no: p.pay_order_no, amount: p.total_amount })),
      };
      const ok = e.code === 0 && actual.ttStatus === '5' && actual.contractStatus === '5' && acc > 0;
      return { ok, defect: !ok, result: { expect: '页面审核通过后 TT=5、合同=5（生效中），生成合同账户与初始保证金账单', actual } };
    }

    // ---------- TC-CT-017 OA 审批通过回调回写 ----------
    if (mode === 'oa-callback') {
      const s = await save(baseTT({ memo: 'HTAI-OACB-' + Date.now() }));
      const id = s.data?.id;
      if (!id) return { ok: false, result: { reason: 'save 未返回 TT id', resp: s } };
      await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
      const before = await ttOf(id);
      const cb = await api('GET', `/huanghe/tradeTicket/ttApprove?ttId=${id}&approveStatus=4`);
      const after = await ttOf(id);
      const ct = after?.contract_id ? (await q('SELECT id,status FROM dbt_contract WHERE id=?', [after.contract_id]))[0] : null;
      const actual = { ttId: id, before: { ttStatus: String(before?.status) }, cbStatus: cb.status, cbCode: cb.code, cbMsg: cb.msg, after: { ttStatus: String(after?.status), approveStatus: after?.approve_status || null, contractId: after?.contract_id, contractStatus: ct ? String(ct.status) : null } };
      const ok = cb.code === 0 && actual.after.approveStatus === '4' && actual.after.contractId === before.contract_id;
      return { ok, defect: !ok, result: { expect: 'ttApprove 回调返回 code=0，回写该 TT 的 approve_status=4 且关联合同仍指向同一合同', actual } };
    }

    // ---------- TC-CT-019 双审批顺序：OA 先 / 页面先 均通过才生效 ----------
    if (mode === 'dual-approval') {
      const mk = async tag => {
        const s = await save(baseTT({ memo: `HTAI-DUAL-${tag}-` + Date.now() }));
        const id = s.data?.id;
        await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
        return id;
      };
      const snap = async id => {
        const tt = await ttOf(id);
        const ct = tt?.contract_id ? (await q('SELECT id,status FROM dbt_contract WHERE id=?', [tt.contract_id]))[0] : null;
        return { ttStatus: String(tt?.status), approveStatus: tt?.approve_status || null, contractStatus: ct ? String(ct.status) : null };
      };
      // 顺序 A：OA 先 → 页面后
      const idA = await mk('A');
      await api('GET', `/huanghe/tradeTicket/ttApprove?ttId=${idA}&approveStatus=4`);
      const afterOaOnly = await snap(idA);
      const exA = await api('POST', '/huanghe/tradeTicket/examine', { examineId: idA, examineStatus: 1, examineContext: 'AITF 双审批页面通过' });
      const finalA = await snap(idA);
      // 顺序 B：页面先 → OA 后
      const idB = await mk('B');
      const exB = await api('POST', '/huanghe/tradeTicket/examine', { examineId: idB, examineStatus: 1, examineContext: 'AITF 页面先通过' });
      const afterPageOnly = await snap(idB);
      const cbB = await api('GET', `/huanghe/tradeTicket/ttApprove?ttId=${idB}&approveStatus=4`);
      const finalB = await snap(idB);
      const actual = {
        orderA_oaFirst: { ttId: idA, afterOaOnly, examineCode: exA.code, examineMsg: exA.msg, final: finalA },
        orderB_pageFirst: { ttId: idB, examineCode: exB.code, afterPageOnly, cbCode: cbB.code, final: finalB },
      };
      const singleNotEffective = (s) => s.ttStatus !== '5' && s.contractStatus !== '5';
      const effective = (s) => s.ttStatus === '5' && s.contractStatus === '5';
      const ok = singleNotEffective(afterOaOnly) && effective(finalA) && singleNotEffective(afterPageOnly) && effective(finalB);
      return { ok, defect: !ok, result: { expect: '仅单边通过（OA 或页面）时 TT/合同均不生效；两边都通过后 TT=5 且合同=5', actual } };
    }

    // ---------- TC-CT-022 拆分 TT 审批不通过：子合同作废、原合同量恢复 ----------
    if (mode === 'split-reject') {
      const pre = await createEffectiveContract({ contractType: 1, num: 100, tag: 'HTAI-SPLITRJ-PRE' });
      if (!pre.ok) return { ok: false, result: { reason: '前置合同创建失败', pre } };
      const parentBefore = (await q('SELECT id,contract_code,status,contract_num FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
      const splitNum = 20;
      const payload = baseTT({
        applyType: 3, sourceContractId: pre.contractId, contractNum: splitNum, applyNum: splitNum,
        memo: 'HTAI-SPLITRJ-' + Date.now(),
        ttDetailAddDTO: { totalAmount: 60000, taxAmount: 4954.13, notTaxAmount: 55045.87, depositAmount: 6000 },
        ttGoodsAddDTOList: [mkGoods({ num: splitNum, allocNum: splitNum })],
      });
      const s = await save(payload);
      const id = s.data?.id;
      if (!id) return { ok: false, result: { reason: '拆分 TT 保存失败', resp: s } };
      const cm = await api('GET', '/huanghe/tradeTicket/commit?id=' + id);
      const afterCommit = await ttOf(id);
      const childId = afterCommit.contract_id;
      const childAfterCommit = childId ? (await q('SELECT id,contract_code,status,parent_id,contract_num FROM dbt_contract WHERE id=?', [childId]))[0] : null;
      const ex = await api('POST', '/huanghe/tradeTicket/examine', { examineId: id, examineStatus: 2, examineContext: 'AITF 拆分驳回' });
      const ttAfter = await ttOf(id);
      const childAfter = childId ? (await q('SELECT id,status FROM dbt_contract WHERE id=?', [childId]))[0] : null;
      const parentAfter = (await q('SELECT id,status,contract_num FROM dbt_contract WHERE id=?', [pre.contractId]))[0];
      const actual = {
        ttId: id, preContract: { id: parentBefore.id, code: parentBefore.contract_code, num: parentBefore.contract_num, status: String(parentBefore.status) },
        commitCode: cm.code, ttAfterCommit: { status: String(afterCommit?.status), contractId: childId }, childAfterCommit: childAfterCommit ? { id: childAfterCommit.id, status: String(childAfterCommit.status), num: childAfterCommit.contract_num } : null,
        examineCode: ex.code, examineMsg: ex.msg,
        afterReject: { ttStatus: String(ttAfter?.status), childStatus: childAfter ? String(childAfter.status) : null, parentStatus: String(parentAfter?.status), parentNum: parentAfter?.contract_num },
      };
      const ok = cm.code === 0 && !!childId && ex.code === 0 && actual.afterReject.ttStatus === '6'
        && actual.afterReject.childStatus === '7' && String(actual.afterReject.parentNum) === String(parentBefore.contract_num) && actual.afterReject.parentStatus === '5';
      return { ok, defect: !ok, result: { expect: '拆分 TT 驳回后：TT=6、子合同=7(已作废)、原合同仍生效(status=5)且数量恢复为 100', actual } };
    }

    return { ok: false, result: { reason: `未知 mode: ${mode}` } };
  } finally { await conn.end(); }
}
