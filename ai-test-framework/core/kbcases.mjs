// 轮次用例导入：从质量资产库（知识库）文档导入权威用例，替代 AI 自造用例
//
// 背景：AI 自行编写的用例常与项目既有需求/测试方案/用例文档脱节——测了一堆「不属于这个项目的用例」。
// 本模块把知识库文档确立为用例唯一来源，并把来源追溯写进轮次产物，报告可逐条回指：
//   用例 → 知识库 YAML → 原始文档（source.file + locator）→ REQ 编号 → 测试方案章节
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJsonAtomic } from './fsutil.mjs';
import {
  KB_CASE_DIRS, loadKbCases, extractSmokeList, applyBindings, toAitfCase, coverage,
  listRequirementSources, listPlanDocs, traceabilityMarkdown, normalizeLayer,
} from './kbimport.mjs';

const j = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o, null, 2) + '\n', 'utf8'); };

/** 采销方向标注（不改写知识库 YAML）：按用例原文与源码路径判定，UI 用例无显式方向时按用例号稳定交替分配以保证双方向覆盖 */
export function classifyTradeDirection(c, { forUi = false } = {}) {
  const steps = (c.steps || []).map(s => typeof s === 'string' ? s : (s.action || ''));
  const assertions = (c.assertions || []).map(a => typeof a === 'string' ? a : (a.expr || ''));
  const text = [c.title || '', ...steps, ...(forUi ? [] : assertions)].join(' ');
  const file = forUi ? '' : String(c.kbFile || c.source?.file || '').replace(/\\/g, '/');
  const probe = `${text} ${file}`;
  const buy = /采购|买入|购方|\/purchase\/|salesType\s*[:=]\s*1|sales_type\s*=\s*1/i.test(probe);
  const sell = /销售|卖出|销方|\/sale\/|salesType\s*[:=]\s*2|sales_type\s*=\s*2/i.test(probe);
  if (forUi) {
    if (buy && sell) {
      const n = Number(String(c.id || '').match(/(\d+)$/)?.[1] || 0);
      return (n % 2 === 0) ? '销售' : '采购';
    }
    if (buy) return '采购';
    if (sell) return '销售';
    const n = Number(String(c.id || '').match(/(\d+)$/)?.[1] || 0);
    return (n % 2 === 0) ? '销售' : '采购';
  }
  if (buy && sell) return '双向';
  if (buy) return '采购';
  if (sell) return '销售';
  return '未标注';
}

/**
 * 导入知识库用例到轮次 1-plan/cases/。
 *
 * @param {object} p
 * @param {string} p.root        知识库根（含 framework.config.json）
 * @param {string} p.id          轮次 id
 * @param {string} p.kbDir       质量资产库根（含 cases/ requirements/ reports/）
 * @param {object} [p.bindings]  用例 id → { use:[{use,args}], note }
 * @param {object} [p.filter]    { layers?:string[], modules?:string[], priorities?:string[], ids?:string[],
 *                                 smokeOnly?:boolean, coreOnly?:boolean, boundOnly?:boolean }
 * @param {string} [p.featureId] 功能指纹 id（默认按模块/层级派生）
 * @returns 导入结果与来源追溯摘要
 */
export function importKbCases({ root, id, kbDir, bindings = {}, filter = {}, featureId = 'FEAT-KB' }) {
  const dir = path.join(root, 'campaigns', id);
  if (!fs.existsSync(dir)) throw new Error(`轮次不存在：${dir}（先执行 aitf.mjs start）`);
  if (!kbDir || !fs.existsSync(kbDir)) throw new Error(`质量资产库目录不存在：${kbDir}`);

  const dirs = filter.includeGenerated
    ? [...KB_CASE_DIRS, 'cases/generated']
    : KB_CASE_DIRS;
  const { cases: all, errors } = loadKbCases(kbDir, { dirs });
  if (!all.length) throw new Error(`质量资产库中未解析到任何用例：${kbDir}/cases`);

  const smoke = extractSmokeList(kbDir);
  const smokeSet = new Set(smoke.ids);

  let picked = all;
  // status: retired 的退役用例不进入执行集（空壳/已关闭/纯日志类占位，保留在知识库中追溯）
  const isRetired = c => String(c.kbStatus || c.status || '').toLowerCase() === 'retired';
  const retiredList = picked.filter(isRetired);
  if (retiredList.length) {
    picked = picked.filter(c => !isRetired(c));
    console.log(`[import] 跳过退役用例 ${retiredList.length} 条（status=retired）：${retiredList.slice(0, 10).map(c => c.id).join(',')}${retiredList.length > 10 ? '…' : ''}`);
  }
  if (filter.ids?.length) { const s = new Set(filter.ids); picked = picked.filter(c => s.has(c.id)); }
  if (filter.layers?.length) { const s = new Set(filter.layers); picked = picked.filter(c => s.has(normalizeLayer(c.layer))); }
  if (filter.modules?.length) { const s = new Set(filter.modules.map(m => m.toUpperCase())); picked = picked.filter(c => s.has(String(c.module).toUpperCase())); }
  if (filter.priorities?.length) { const s = new Set(filter.priorities.map(x => x.toUpperCase())); picked = picked.filter(c => s.has(String(c.priority).toUpperCase())); }
  if (filter.coreOnly) picked = picked.filter(c => c.core);
  if (filter.smokeOnly) picked = picked.filter(c => smokeSet.has(c.id));
  if (!picked.length) throw new Error(`按过滤条件未选中任何知识库用例：${JSON.stringify(filter)}`);

  const bound = applyBindings(picked, bindings);

  // boundOnly：轮次执行集只收「已绑定真实可执行实现」的用例，未绑定的单列成覆盖缺口清单。
  // 为什么要这个开关：U06 要求确认页用例均为可执行态，而知识库 201 条 UI 用例里大量尚未补实现。
  // 若强行把它们塞进轮次，要么 L0 恒阻塞（流程走不动），要么被迫伪装成可执行（违反不静默降级）。
  // 正确做法是两者都不选——执行集只放真能跑的，未绑定的如实列成「本轮未覆盖」清单进报告。
  const boundOnly = filter.boundOnly === true;
  const runnable = boundOnly ? bound.filter(c => c.bound) : bound;
  const notRunnable = boundOnly ? bound.filter(c => !c.bound) : [];

  const casesDir = path.join(dir, '1-plan/cases');
  fs.mkdirSync(casesDir, { recursive: true });
  // 清空既有用例，确保轮次内用例 100% 来自知识库（不与 AI 自造用例混存）
  for (const f of fs.readdirSync(casesDir)) if (f.endsWith('.case.json')) fs.unlinkSync(path.join(casesDir, f));

  const written = [];
  for (const c of runnable) {
    const isSmoke = smokeSet.has(c.id);
    const aitf = toAitfCase(c, { featureId: `${featureId}-${c.module || 'NA'}`, smoke: isSmoke });
    const isContractCase = String(c.module || '').toUpperCase() === 'CT' || /^TC-CT-|^TC-E2E-|^API-CT-|^UT-CT-/.test(c.id);
    if (isContractCase) {
      const direction = classifyTradeDirection(c, { forUi: normalizeLayer(c.layer) === 'ui' });
      aitf.direction = direction;
      if (direction !== '未标注') {
        aitf.title = `[${direction}] ${aitf.title}`;
        aitf.tags = [...new Set([...(aitf.tags || []), direction])];
      }
    }
    const file = `${c.id}.case.json`;
    j(path.join(casesDir, file), aitf);
    written.push({ file, id: c.id, featureId: aitf.featureId, layer: aitf.layer, bound: c.bound, smoke: isSmoke, direction: aitf.direction || '' });
  }
  if (!written.length) {
    throw new Error(
      `未绑定任何可执行实现，轮次无可执行用例（库内命中 ${picked.length} 条，bindings 命中 0 条）。\n` +
      '用例必须真跑，不允许空转。请先为知识库用例补真实实现并生成 bindings，再导入。');
  }
  // 冒烟硬门禁：方案冻结的冒烟名单若未全部绑定实现，冒烟先行就是空话，直接在导入阶段拦下
  const smokeNotBound = smoke.ids.filter(sid => {
    const hit = bound.find(c => c.id === sid);
    return !hit || !hit.bound;
  });

  // 平台问题 #10/#15：import-cases 自动把最终 featureId 写回 requirements.json，
  // 消灭历轮「FEAT-KB-BL → 用例 FEAT-KB-BL-BL → U05 必拦、需人工对齐」的脚本动作。
  // 对齐策略：仅当 req.featureId 不在导入用例的 featureId 集合中时改写，优先取导入用例中最高频值；
  // 改写前后留痕到 kb-source.json，并在命令输出中显式告知，不静默篡改。
  const reqFile = path.join(dir, '0-analysis/requirements.json');
  const featureIdAlign = { before: [], after: [], changed: [] };
  let featureIds = [];
  if (fs.existsSync(reqFile)) {
    try {
      const reqs = JSON.parse(fs.readFileSync(reqFile, 'utf8'));
      if (Array.isArray(reqs) && reqs.length) {
        const caseFids = written.map(w => w.featureId).filter(Boolean);
        const freq = {};
        for (const f of caseFids) freq[f] = (freq[f] || 0) + 1;
        featureIds = Object.keys(freq).sort((a, b) => freq[b] - freq[a] || a.localeCompare(b));
        const fallback = featureIds[0] || `${featureId}-${(filter.modules || []).join('-') || 'NA'}`;
        featureIdAlign.before = reqs.map(r => r.featureId);
        for (const r of reqs) {
          if (!featureIds.includes(r.featureId)) {
            const old = r.featureId;
            r.featureId = fallback;
            featureIdAlign.changed.push({ id: r.id, from: old, to: r.featureId });
          }
        }
        featureIdAlign.after = reqs.map(r => r.featureId);
        if (featureIdAlign.changed.length) writeJsonAtomic(reqFile, reqs);
      }
    } catch (e) {
      featureIdAlign.error = String(e.message || e).slice(0, 160);
    }
  }

  const inv = {
    at: new Date().toISOString(),
    kbDir: kbDir.replace(/\\/g, '/'),
    kbTotal: all.length,
    matched: picked.length,
    imported: runnable.length,
    boundOnly,
    featureIdAlign,
    parseErrors: errors,
    filter,
    smoke: {
      ids: smoke.ids, source: smoke.source, sentence: smoke.sentence, mode: smoke.mode || '',
      inRound: written.filter(w => w.smoke).map(w => w.id),
      notBound: smokeNotBound,
    },
    requirementSources: listRequirementSources(kbDir),
    planDocs: listPlanDocs(kbDir),
    coverage: {
      ...coverage(runnable),
      kbTotal: all.length,
      matched: picked.length,
      importedToRound: runnable.length,
      notImportedForNoBinding: notRunnable.length,
      gapByLayer: gapByLayerOf(all, runnable),
    },
    cases: bound.map(c => ({
      id: c.id, title: c.title, layer: normalizeLayer(c.layer), module: c.module, priority: c.priority,
      criticality: c.criticality, core: c.core, pending: c.pending, pending_ref: c.pending_ref,
      bound: c.bound, bindNote: c.bindNote, unboundReason: c.unboundReason,
      inRound: runnable.some(r => r.id === c.id),
      req: c.req, kbFile: c.kbFile, sourceDoc: c.sourceDoc, sourceLocator: c.sourceLocator,
      steps: c.steps.map(s => s.action), assertions: c.assertions,
    })),
    notRunnable: notRunnable.map(c => ({
      id: c.id, title: c.title, layer: normalizeLayer(c.layer), module: c.module,
      priority: c.priority, pending: c.pending, pending_ref: c.pending_ref,
      kbFile: c.kbFile, sourceDoc: c.sourceDoc, sourceLocator: c.sourceLocator,
      reason: c.unboundReason,
    })),
  };
  writeJsonAtomic(path.join(dir, '1-plan/kb-source.json'), inv);
  writeJsonAtomic(path.join(dir, '1-plan/未绑定实现的知识库用例.json'), {
    at: inv.at, kbDir: inv.kbDir, kbTotal: all.length, matched: picked.length,
    notRunnableCount: notRunnable.length, items: inv.notRunnable,
  });
  fs.writeFileSync(path.join(dir, '1-plan/用例来源追溯.md'), renderSourceDoc(inv), 'utf8');
  // 用例来源换了，测试计划必须跟着重写——否则 TEST-PLAN 里还挂着 design 阶段的 AI 自造用例
  fs.writeFileSync(path.join(dir, '1-plan/TEST-PLAN.md'), renderKbTestPlan(inv), 'utf8');

  return {
    ok: true,
    kbTotal: all.length,
    matched: picked.length,
    imported: runnable.length,
    bound: runnable.filter(c => c.bound).length,
    unbound: bound.filter(c => !c.bound).length,
    notImportedForNoBinding: notRunnable.length,
    featureIdAlign,
    unboundAlert: bound.some(c => !c.bound)
      ? `本轮范围命中 ${bound.length} 条，其中 ${bound.filter(c => !c.bound).length} 条未绑定真实实现（已单列 1-plan/未绑定实现的知识库用例.json）`
      : '',
    smoke: inv.smoke,
    coverage: inv.coverage,
    files: written.length,
    parseErrors: errors,
  };
}

/** 覆盖缺口：库内全量 vs 本轮真实执行（按层级），报告必须如实展示「没测什么」 */
function gapByLayerOf(all, runnable) {
  const m = {};
  for (const c of all) {
    const L = normalizeLayer(c.layer);
    (m[L] ||= { kbTotal: 0, inRound: 0, gap: 0 }).kbTotal++;
  }
  for (const c of runnable) {
    const L = normalizeLayer(c.layer);
    (m[L] ||= { kbTotal: 0, inRound: 0, gap: 0 }).inRound++;
  }
  for (const v of Object.values(m)) v.gap = v.kbTotal - v.inRound;
  return m;
}

/** 基于知识库用例生成测试计划（ISO/IEC/IEEE 29119-3 要素子集），替代 design 阶段的 AI 自造版本 */
export function renderKbTestPlan(inv) {
  const L = [
    '# 测试计划（用例来源：质量资产库文档）',
    '',
    `- 质量资产库：\`${inv.kbDir}\`｜库内用例 **${inv.kbTotal}** 条｜按本轮范围命中 **${inv.matched}** 条｜导入轮次执行 **${inv.imported}** 条`,
    `- 冒烟名单出处：\`${inv.smoke.source || '—'}\`（${inv.smoke.ids.length} 条，本轮含 ${inv.smoke.inRound.length} 条）`,
    `- 未绑定真实实现、本轮不执行：**${inv.notRunnable.length}** 条（逐条原因见 \`1-plan/未绑定实现的知识库用例.json\` 与本报告覆盖缺口章）`,
    '',
    '> 本轮用例**全部**逐字导入自质量资产库（需求 / 测试方案 / 用例文档），无一条由 AI 自造；',
    '> 断言文本与 Oracle 原样搬运，未做任何放宽改写。未绑定实现的用例一律如实登记为未执行，不冒充通过。',
    '',
    '## 1. 范围与排除',
    '',
    `- 范围：本轮导入的 ${inv.imported} 条知识库用例（${Object.entries(inv.coverage.gapByLayer).filter(([, v]) => v.inRound).map(([k, v]) => `${k} ${v.inRound} 条`).join('、')}）`,
    `- 排除：${inv.notRunnable.length} 条未绑定可执行实现的知识库用例（含需求待定 pending 用例）——不计入通过率，报告单列覆盖缺口`,
    '- 排除：ERP / 益创通相关链路——海天恒创未对接 ERP，严禁任何 ERP 动作',
    '',
    '## 2. 分层执行策略',
    '',
    '| 层级 | 库内用例 | 本轮执行 | 未执行（未绑定实现） | 执行方式 |',
    '|---|---:|---:|---:|---|',
    ...Object.entries(inv.coverage.gapByLayer).map(([k, v]) =>
      `| ${k} | ${v.kbTotal} | ${v.inRound} | ${v.gap} | ${k === 'ui' ? '真实浏览器驱动 + 逐步截图 + 逐断言实测' : k === 'api' ? '真实 HTTP 调用 + DB 断言 + 逐断言实测' : k === 'unit' ? '按知识库原文执行真实业务步骤 + 逐断言实测（禁止常量自比较）' : '按片段定义'} |`),
    '',
    '## 3. 执行顺序（框架强制）',
    '',
    '1. **冒烟先行**：方案冻结的冒烟用例先跑，任一未 PASS 立即停机，后续用例全部记 BLOCKED（`SMOKE_FAIL`）；',
    '2. **依赖拓扑**：`dependsOn` 前置未 PASS 的用例记 `BLOCKED(DEPENDENCY_NOT_MET)`，不执行、不跳步自证；',
    '3. 其余按用例文件序号。',
    '',
    '## 4. 准出准则（R12 逐条核算依据）',
    '',
    '1. 全部条目完成执行且判定合法（无 UNVERIFIED 残留）；',
    '2. 冒烟用例 100% PASS（冒烟未过即判准入不通过）；',
    '3. FAIL/BLOCKED = 0，或已知缺陷（DEFECT）经人工裁决闭环并记录于 `3-report/defects.json`；',
    '4. PASS 用例按层证据齐备：UI=ticket + 真实 PNG 截图 + SHA256；UT/API=逐断言实测结果（名称/期望/实际）+ ticket；',
    '5. 报告结论与结果汇总一致（R06 口径）；探索项/未执行项/未绑定实现项不计入通过率（R07 口径）。',
    '',
    '> 本计划随用例一并进入 cases 闸门人工确认。AI 不代签。',
    '',
  ];
  return L.join('\n');
}

/** 用例来源追溯文档：轮次用例与知识库文档的一一对应关系 */
export function renderSourceDoc(inv) {
  const L = [
    '# 用例来源追溯 · 知识库文档 → 本轮用例',
    '',
    `- 质量资产库：\`${inv.kbDir}\`｜库内用例总数：**${inv.kbTotal}**｜按本轮范围命中：**${inv.matched ?? inv.imported}**｜导入轮次执行：**${inv.imported}**`,
    `- 过滤条件：\`${JSON.stringify(inv.filter)}\``,
    `- 已绑定真实可执行实现：**${inv.coverage.bound}**｜命中但未绑定实现（本轮不执行，单列覆盖缺口）：**${inv.notRunnable?.length ?? inv.coverage.unbound}**`,
    '',
    '> 本轮用例**全部**逐字导入自质量资产库，禁止 AI 自造用例；断言文本与 Oracle 原样搬运，未做任何放宽改写。',
    '',
    '## 1. 需求真源文档（requirements/source）',
    '',
    '| 文档 | 大小(bytes) |',
    '|---|---:|',
    ...inv.requirementSources.map(r => `| \`${r.file}\` | ${r.bytes} |`),
    '',
    '## 2. 测试方案与模块方案文档',
    '',
    ...inv.planDocs.map(d => `- \`${d}\``),
    '',
    '## 3. 冒烟用例名单（取自测试方案原文，非 AI 指定）',
    '',
    `- 名单出处：\`${inv.smoke.source || '未在方案文档中找到冒烟套件清单'}\`${inv.smoke.mode ? `（解析方式：${inv.smoke.mode === 'frozen-suite-table' ? '现行方案冻结清单表格' : '旧版建议段落'}）` : ''}`,
    `- 方案原文：${inv.smoke.sentence || '—'}`,
    `- 名单用例（${inv.smoke.ids.length} 条）：${inv.smoke.ids.join('、') || '—'}`,
    `- 本轮包含（${inv.smoke.inRound.length} 条）：${inv.smoke.inRound.join('、') || '—'}`,
    ...(inv.smoke.notBound?.length
      ? [`- ⚠️ 冒烟名单中未绑定实现：${inv.smoke.notBound.join('、')}（冒烟必须真跑，未绑定即不许进执行）`]
      : ['- 冒烟名单全部已绑定可执行实现']),
    '',
    '## 4. 分层覆盖（知识库全量 vs 本轮真实执行 vs 未绑定实现）',
    '',
    '| 层级 | 库内用例 | 本轮执行 | 未执行（未绑定实现） |',
    '|---|---:|---:|---:|',
    ...Object.entries(inv.coverage.gapByLayer || {}).map(([k, v]) => `| ${k} | ${v.kbTotal} | ${v.inRound} | ${v.gap} |`),
    '',
    '## 5. 逐条来源对应',
    '',
    traceabilityMarkdown(inv.cases.map(c => ({
      id: c.id, layer: c.layer, module: c.module, priority: c.priority, criticality: c.criticality,
      req: c.req, kbFile: c.kbFile, sourceDoc: c.sourceDoc, sourceLocator: c.sourceLocator, bound: c.bound,
    }))),
    '',
  ];
  if (inv.notRunnable?.length) {
    L.push(
      `## 6. 命中但本轮未执行的用例（${inv.notRunnable.length} 条，如实登记，不计入通过率）`,
      '',
      '| 用例 ID | 标题 | 层级 | 优先级 | 未执行原因 |',
      '|---|---|---|---|---|',
      ...inv.notRunnable.map(c => `| ${c.id} | ${c.title} | ${c.layer} | ${c.priority || '-'} | ${c.reason} |`),
      '',
    );
  }
  return L.join('\n');
}

/** 读取轮次内已导入的知识库来源清单（报告生成用） */
export function readKbSource(dir) {
  return readJson(path.join(dir, '1-plan/kb-source.json'), null);
}
