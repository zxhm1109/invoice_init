// 海天 UI 失败原因可读化与步骤覆盖审计（2026-12-29 用户反馈整改）
// 目标：把「页面可达=true；业务查询200=false；提示=[无]」这种无语义输出，
// 改写为「申请单未实际创建 / 页面报错 / 字段不正确 / 步骤未执行」+ 可核查细节。
// 同时逐条审计知识库 steps 与实际页面交互的覆盖度，区分：
//   EXECUTOR_STEP_SKIP（步骤明确但执行器未做）与 STEP_DETAIL_INSUFFICIENT（步骤本身过粗）。

const ACTION_WORDS = /新增|创建|录入|填写|选择|点击|保存|提交|审核|通过|驳回|作废|停用|启用|编辑|修改|变更|核销|结算|关联|导入|导出|查询|搜索|查看|切换|撤销|取消/;
const CONCRETE_WORDS = /\d|「[^」]+」|[a-z_]{4,}|=|＝/;

export function auditStepCoverage(yaml, stepResults = [], opts = {}) {
  const steps = yaml?.steps || [];
  const total = steps.length;
  const validMsgRe = /请选择|请输入|必填|不能为空|请填写/;
  const mutatingRe = /POST|PUT|DELETE/;
  // 本系统查询接口大量使用 POST，必须再按保存/提交类路径过滤，防止「点了新增+查询200」被误算步骤已执行
  const saveReqRe = /save|submit|add|create|commit|deal|confirm|audit|approve|reject|void|cancel|update|modify|settle|write|delivery|invoice|pay/i;
  const businessAction = /新增|创建|录入|填写|选择|点击|保存|提交|审核|通过|驳回|作废|停用|启用|编辑|修改|变更|核销|结算|关联|导入|导出|点价|转月|洗盘|成交/;
  let executed = 0;
  const unexecuted = [];
  const insufficientDetail = [];
  const formUnresolved = [];
  const unresolvedControls = [];
  steps.forEach((s, i) => {
    const action = String(s?.action || '').trim();
    const baseAction = action.split('｜')[0].trim();
    const sr = stepResults.find(x => x?.index === i + 1 || x?.step === i + 1) || stepResults[i];
    const clicked = sr?.clickedList || (sr?.clicked ? [sr.clicked] : []);
    const msgs = sr?.messages || [];
    const reqs = sr?.requests || [];
    const hasValidErr = msgs.some(m => validMsgRe.test(m));
    const hasBusinessClick = clicked.some(c => !c.startsWith('(仅查询兜底)') && businessAction.test(c));
    const needsMutation = /新增|创建|录入|保存|提交|修改|编辑|点价|转月|洗盘|成交|关联|核销|作废|停用|启用|审核/.test(baseAction);
    const hasMutation = reqs.some(r => mutatingRe.test(r) && /\s->\s2\d\d/.test(r) && saveReqRe.test(r)) || (opts.dbDiff || []).length > 0;
    const did = !!(sr?.ok && hasBusinessClick && !hasValidErr && (!needsMutation || hasMutation));
    if (did) executed++;
    const abstract = s?.ui?.unresolved === true || sr?.executionMode === 'legacy-inferred'
      || !ACTION_WORDS.test(baseAction) || (!CONCRETE_WORDS.test(baseAction) && baseAction.length < 24)
      || /按场景关注点逐项执行|核对页面提示、列表\/详情状态与数据落库结果/.test(baseAction);
    if (!did) {
      const reason = hasValidErr ? `表单必填未解析：${msgs.filter(m => validMsgRe.test(m)).join(' / ')}`
        : s?.ui?.unresolved === true ? '前端控件真源目录无对应控件，未发起猜测性点击'
          : needsMutation && !hasMutation ? '未产生真实保存/提交请求或数据库无变化'
            : (sr?.error || sr?.blockReason || '页面未定位到对应业务控件');
      unexecuted.push({ index: i + 1, action: baseAction.slice(0, 160), reason });
    }
    if (hasValidErr) formUnresolved.push({ index: i + 1, messages: msgs.filter(m => validMsgRe.test(m)).slice(0, 3) });
    if (abstract) insufficientDetail.push({ index: i + 1, action: baseAction.slice(0, 160) });
    if (s?.ui?.unresolved === true || (sr?.unresolvedFields || []).length) {
      unresolvedControls.push({ index: i + 1, fields: sr?.unresolvedFields || [], uiUnresolved: !!s?.ui?.unresolved });
    }
  });
  const detailedButSkipped = unexecuted.filter(u => !insufficientDetail.some(x => x.index === u.index));
  return {
    totalSteps: total, executedSteps: executed,
    coverage: total ? Number((executed / total).toFixed(3)) : 0,
    unexecuted, insufficientDetail, detailedButSkipped, formUnresolved, unresolvedControls,
    issueCodes: [
      ...(detailedButSkipped.length ? ['EXECUTOR_STEP_SKIP'] : []),
      ...(insufficientDetail.length ? ['STEP_DETAIL_INSUFFICIENT'] : []),
      ...(formUnresolved.length ? ['FORM_FIELD_UNRESOLVED'] : []),
    ],
  };
}

/** 生成人类可读的失败结论；绝不把技术布尔值直接展示给测试负责人 */
export function classifyFailure({ docKind = '业务单据', expr = '', pageOk = true, requests = [], messages = [], netErrors = [], dbCreated = false, dbRow = null, stepCoverage = null, expectedFields = null }) {
  const reqText = (requests || []).join(' | ');
  const msgText = (messages || []).join(' / ');
  const httpErr = (requests || []).find(r => /\s->\s[45]\d\d/.test(r));
  const jsErr = (netErrors || []).find(x => /JS_ERROR|REQ_FAIL/.test(x));
  const productErr = (messages || []).find(m => /SQLSyntaxErrorException|Unknown column|NullPointerException|系统异常|操作失败|报错|异常/.test(m));
  const validMsg = (messages || []).find(m => /必填|请输入|请选择|不能为空|请填写|超过|不允许|禁止/.test(m));
  const saveReq = (requests || []).find(r => /(save|submit|add|create|commit|deal|update)\b/i.test(r));

  let category, summary;
  if (httpErr || jsErr || productErr) {
    category = 'PAGE_ERROR';
    summary = `页面报错：${productErr || httpErr || jsErr}；${docKind}未完成创建/提交`;
  } else if (!pageOk) {
    category = 'PAGE_UNREACHABLE';
    summary = `页面不可达或渲染异常；${docKind}未实际创建`;
  } else if (validMsg) {
    category = 'FORM_VALIDATION';
    summary = `表单校验拦截「${validMsg}」；${docKind}未实际创建`;
  } else if (stepCoverage && stepCoverage.totalSteps > 0 && stepCoverage.executedSteps === 0) {
    category = 'STEP_NOT_EXECUTED';
    summary = `步骤未执行：知识库 ${stepCoverage.totalSteps} 步均未在页面定位到对应控件/保存动作，${docKind}未实际创建（属执行器覆盖缺口或步骤需细化）`;
  } else if (!dbCreated && !saveReq) {
    category = 'NOT_CREATED';
    summary = `${docKind}未实际创建：未触发保存/提交请求，且数据库无新增记录`;
  } else if (!dbCreated) {
    category = 'SAVE_NO_DB_ROW';
    summary = `已触发保存但${docKind}未落库：${saveReq}；提示=${msgText || '无'}；数据库无新增记录`;
  } else {
    category = 'FIELD_MISMATCH';
    const diff = expectedFields && dbRow
      ? Object.entries(expectedFields).filter(([k, v]) => String(dbRow[k]) !== String(v)).map(([k, v]) => `${k} 期望=${v} 实际=${dbRow[k]}`).join('；')
      : '';
    summary = `${docKind}已创建但断言字段/状态不正确：${diff || `实际落库=${JSON.stringify(dbRow || {}).slice(0, 200)}`}；期望=${String(expr).slice(0, 120)}`;
  }
  return {
    category, summary,
    details: {
      expected: String(expr).slice(0, 220),
      requests: (requests || []).slice(-12),
      messages: (messages || []).slice(0, 6),
      netErrors: (netErrors || []).slice(0, 6),
      dbRow: dbRow ? JSON.stringify(dbRow).slice(0, 400) : '',
      stepCoverage,
    },
  };
}
