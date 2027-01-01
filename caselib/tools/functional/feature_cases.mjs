// ============================================================================
// 功能用例库（业务功能维度）· 稳定 FC-* 编号 + 中文功能名 + 用例/脚本绑定 + 版本对比
// 产出：cases/feature-cases.json
// 用法（统一经 bash tools/ft）：
//   build                     重建功能卡片（YAML用例 + ST用例 + 回归链路用例 + 历史执行聚合）
//   list [过滤]                列出功能卡片
//   show <FC-ID>               查看功能卡片（用例、脚本、执行入口、历史版本）
//   match <关键词>             按中文/别名/接口检索功能
//   run <FC-ID>                输出该功能的全部复用命令（一键复制执行）
//   diff <FC-ID> <shaA> <shaB> 两版本逐断言对比 + 是否符合需求结论
// 设计口径：
//   复用 = 同一业务功能下次直接跑已绑定的用例/脚本，不再新写脚本；
//   版本对比 = 同一功能在两个 commit 的断言逐条对齐，判定需求口径是否保持。
// ============================================================================
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { pathToFileURL } from 'url';
import { HERE as CONFIG_HERE, project } from '../lib/config.mjs';
import { versionRootDirs } from '../lib/report_roots.mjs';

const HERE = CONFIG_HERE.replace(/\\/g, '/');
const OUT = `${HERE}/cases/feature-cases.json`;
const ASSETS = `${HERE}/cases/case-assets.json`;
const SUITE = `${HERE}/cases/core-regression-suite.yaml`;
const loadJson = (p, fb) => fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fb;

// ---- 功能目录：稳定编号 + 中文功能名 + 别名 + 显式绑定 ----
// 编号规则 FC-<系统>-<域>-<序号>：
//   FC     = Feature Case，功能用例固定前缀
//   <系统> = 被测系统英文缩写，仅 CTRM / YCT（用户确认的两个系统）；跨系统功能不得塞进对方域
//   <域>   = 该系统内业务域英文名前两位大写（CT合同 / FD资金 / DL提货 / PR点价 / IV发票 /
//            CU客户 / PY收付）
//   <序号> = 系统+域内两位流水号，01 起
// legacy_id 只用于兼容旧编号（FC-CT-01 等）的输入解析，输出一律新编号
// 一经发布编号不随脚本/文件名变化；新增功能在所属系统+域末尾追加下一个序号
// 绑定口径：bindCases=回归用例ID；bindRefs=ST/YAML 资产 ID 或 case_id，跨脚本同名用「脚本#用例ID」精确限定；
//           keywords=仅用于检索与辅助绑定，必须命中「用例名称/短名」才算，禁止 route 泛化吸入
// manual_reuse=非 caselib 执行入口（外部系统/skill/MCP）说明，避免把外部功能伪造成已绑定用例
// 系统注册表只收用户明确要求区分的两个系统；其它工具/skill 不算这里的「系统」
const SYSTEMS = {
  CTRM: '主合同系统：/huanghe API + DB 断言 + headless UI，功能卡片主体',
  YCT: '银行流水台账上传：MCP import_bank_flow（funong-yct-payment-bankrecord-upload skill），非 CTRM 接口',
};
const CATALOG = [
  { id: 'FC-CTRM-CT-01', legacy_id: 'FC-CT-01', system: 'CTRM', name: '采购一口价合同新增', domain: 'contract', aliases: ['一口价采购合同创建', '新建一口价合同', '创建一口价采购合同'],
    bindCases: ['A1'], bindRefs: ['CM-E', 'CM-M', 'API-CONTRACT-123'], keywords: ['一口价'], routes: [] },
  { id: 'FC-CTRM-CT-02', legacy_id: 'FC-CT-02', system: 'CTRM', name: '采购基差合同新增', domain: 'contract', aliases: ['创建基差采购合同', '基差合同创建'],
    bindCases: ['B1'], bindRefs: [], keywords: ['基差'], routes: [] },
  { id: 'FC-CTRM-CT-03', legacy_id: 'FC-CT-03', system: 'CTRM', name: '合同变更生成子合同', domain: 'contract', aliases: ['合同拆分', '变更申请', 'applyType=3'],
    bindCases: ['A2b', 'UI-C1'], bindRefs: ['CM-F', 'CM-O', 'run_commit_1203_validity_bankcode.mjs#CM-G5'], keywords: ['变更', '拆分'], routes: [] },
  { id: 'FC-CTRM-CT-04', legacy_id: 'FC-CT-04', system: 'CTRM', name: '合同修改', domain: 'contract', aliases: ['合同修订', 'REVISE', 'applyType=2'],
    bindCases: ['A2', 'UI-M1'], bindRefs: ['CM-G', 'CM-N', 'WK-G6'], keywords: ['修改', 'REVISE'], routes: [] },
  { id: 'FC-CTRM-CT-05', legacy_id: 'FC-CT-05', system: 'CTRM', name: '合同作废与子合同退款', domain: 'contract', aliases: ['合同关闭', '合同失效', 'applyType=5'],
    bindCases: [], bindRefs: ['run_commit_1202_invalid.mjs#CM-G2', 'run_commit_1202_invalid.mjs#CM-G3'], keywords: ['作废'], routes: [] },
  { id: 'FC-CTRM-CT-06', legacy_id: 'FC-CT-06', system: 'CTRM', name: '合同列表可见性与查询', domain: 'contract', aliases: ['采购合同列表', '合同查询'],
    bindCases: ['UI-V1', 'X3'], bindRefs: ['UI-PURCHASE-LIST-01', 'E2E-PURCHASE-QUERY-01', 'run_commit_1202_invalid.mjs#CM-G4'], keywords: ['列表', '可见性'], routes: [] },
  { id: 'FC-CTRM-CT-07', legacy_id: 'FC-CT-07', system: 'CTRM', name: '合同PDF重生成与文件名', domain: 'contract', aliases: ['合同PDF', '单合同PDF重生成'],
    bindCases: ['X4'], bindRefs: ['run_commit_1126_freeze_pdf.mjs#CM-F3'], keywords: ['合同PDF'], routes: [] },
  { id: 'FC-CTRM-CT-08', legacy_id: 'FC-CT-08', system: 'CTRM', name: '合同业务事件埋点', domain: 'contract', aliases: ['sys_bussiness_event', '业务操作事件'],
    bindCases: [], bindRefs: ['CM-E', 'CM-F', 'CM-G', 'CM-J', 'CM-K'], keywords: ['业务事件'], routes: [] },
  { id: 'FC-CTRM-CT-09', system: 'CTRM', name: '协议PDF生成与文件名', domain: 'contract', aliases: ['协议PDF', 'generateProtocolPdf'],
    bindCases: [], bindRefs: ['run_commit_1126_invoice_pdf.mjs#CM-G3', 'API-CONTRACT-094'], keywords: ['协议PDF'], routes: [] },
  { id: 'FC-CTRM-CT-10', system: 'CTRM', name: '计量方式字典与继承', domain: 'contract', aliases: ['计量方式', 'measurement'],
    bindCases: [], bindRefs: ['CM-L', 'CM-M', 'CM-N', 'CM-O'], keywords: ['计量方式'], routes: [] },
  { id: 'FC-CTRM-FD-01', legacy_id: 'FC-FD-01', system: 'CTRM', name: '合同保证金缴纳', domain: 'fund', aliases: ['支付保证金', '定金'],
    bindCases: ['A3'], bindRefs: [], keywords: ['保证金'], routes: [] },
  { id: 'FC-CTRM-FD-02', legacy_id: 'FC-FD-02', system: 'CTRM', name: '合同预付款缴纳', domain: 'fund', aliases: ['添加预付款', '预付款充值'],
    bindCases: ['A4'], bindRefs: ['E2E-PREPAY-LIST-01'], keywords: ['预付款'], routes: [] },
  { id: 'FC-CTRM-FD-03', legacy_id: 'FC-FD-03', system: 'CTRM', name: 'ESB付款报文', domain: 'fund', aliases: ['createdBy', '付款传值'],
    bindCases: [], bindRefs: ['CM-J'], keywords: ['付款报文'], routes: [] },
  { id: 'FC-CTRM-FD-04', system: 'CTRM', name: '银行收付款流水管理', domain: 'fund', aliases: ['CTRM银行流水', 'BankPayment', 'BankReceive'],
    bindCases: [], bindRefs: ['API-PAY-017', 'API-PAY-018', 'API-PAY-021', 'API-PAY-024', 'API-PAY-028', 'API-PAY-029'], keywords: [], routes: [],
    manual_reuse: '# 与 YCT 上传不同：此处是 CTRM 内部 /huanghe/bankPayment、/bankReceive 流水接口' },
  { id: 'FC-CTRM-DL-01', legacy_id: 'FC-DL-01', system: 'CTRM', name: '提货单添加合同', domain: 'delivery', aliases: ['提货加合同', '添加提货合同'],
    bindCases: ['A5', 'B3'], bindRefs: [], keywords: ['添加合同'], routes: [] },
  { id: 'FC-CTRM-DL-02', legacy_id: 'FC-DL-02', system: 'CTRM', name: '提货单确认提货', domain: 'delivery', aliases: ['确认提货', 'UI确认提货'],
    bindCases: ['A6', 'B4'], bindRefs: [], keywords: ['确认提货'], routes: [] },
  { id: 'FC-CTRM-DL-03', legacy_id: 'FC-DL-03', system: 'CTRM', name: '提货结算', domain: 'delivery', aliases: ['提货单结算', '结算'],
    bindCases: ['A7', 'X1'], bindRefs: [], keywords: ['提货结算'], routes: [] },
  { id: 'FC-CTRM-DL-04', legacy_id: 'FC-DL-04', system: 'CTRM', name: '提货委托书PDF', domain: 'delivery', aliases: ['委托书', '提货委托书'],
    bindCases: [], bindRefs: ['CM-P'], keywords: ['委托书'], routes: [] },
  { id: 'FC-CTRM-PR-01', legacy_id: 'FC-PR-01', system: 'CTRM', name: '基差合同点价', domain: 'pricing', aliases: ['点价', '成交生成一口价合同'],
    bindCases: ['B2'], bindRefs: [], keywords: ['点价'], routes: [] },
  { id: 'FC-CTRM-IV-01', legacy_id: 'FC-IV-01', system: 'CTRM', name: '发票申请与蓝票红冲', domain: 'invoice', aliases: ['开票', '红冲', '发票关联', '业财通发票'],
    bindCases: [], bindRefs: ['API-CONTRACT-089', 'API-CONTRACT-085', 'API-CONTRACT-088', 'API-PAY-059', 'API-PAY-061', 'API-PAY-062'], keywords: [], routes: [],
    manual_reuse: '# 发票PDF下载/文件名在 caselib 无用例，不建功能卡片' },
  { id: 'FC-CTRM-CU-01', legacy_id: 'FC-CU-01', system: 'CTRM', name: '客户新增与分类', domain: 'customer', aliases: ['客户管理', 'customerCategory'],
    bindCases: [], bindRefs: ['CM-G6'], keywords: ['客户新增'], routes: [] },
  { id: 'FC-YCT-PY-01', legacy_id: 'FC-SY-01', system: 'YCT', name: '银行流水上传与bankCode', domain: 'payment', aliases: ['流水上传', '银行流水', 'bankCode映射'],
    bindCases: [], bindRefs: ['run_commit_1203_validity_bankcode.mjs#CM-G1'], keywords: [], routes: [],
    manual_reuse: '# 上传走 funong-yct-payment-bankrecord-upload skill → MCP import_bank_flow（bankCode 映射见用户长期偏好）；CM-G1 仅是 CTRM 脚本里的映射源码核对，不是 YCT 运行时用例' },
];

// ---- 回归 suite 用例（稳定 id + 名称 + 链路）----
function suiteCases() {
  const txt = fs.readFileSync(SUITE, 'utf8');
  const out = [];
  // 按链路段切块，段内 - id / name / api / source
  const blocks = txt.split(/\n(?=(?:chain_[A-Z]|cross_checks|ui_layer_cases):)/);
  for (const b of blocks) {
    const chain = (b.match(/^(chain_[A-Z]|cross_checks|ui_layer_cases):/m) || [])[1] || '';
    const re = /^\s+- id:\s*(\S+)\s*\n\s+name:\s*(.+)$/gm;
    let m;
    while ((m = re.exec(b))) {
      const rest = b.slice(m.index, b.indexOf('\n  - id:', m.index + 3) < 0 ? b.length : b.indexOf('\n  - id:', m.index + 3));
      out.push({
        id: m[1], name: m[2].trim(), chain,
        api: (rest.match(/^\s+api:\s*(.+)$/m) || [])[1] || '',
        source: (rest.match(/^\s+source:\s*(.+)$/m) || [])[1] || '',
        script: 'tools/regression/run_core_regression.mjs',
        layer: /UI/.test(m[1]) ? 'UI' : 'API',
      });
    }
  }
  // ui_layer_cases 段是 - id/name 但无 api，上面已覆盖；去重
  return out.filter((c, i, a) => a.findIndex(x => x.id === c.id) === i);
}

// ---- 历史执行聚合：按功能绑定的用例ID + 关键词命中的用例，从 manifest 收集 ----
function collectHistory(boundCaseIds, kwHitIds, scriptFilter = {}) {
  const ids = new Set([...boundCaseIds, ...kwHitIds]);
  const hist = new Map(); // sha -> {sha,date,commits,runs:[{case_id,verdict,assertions,evidence,suite}]}
  const roots = [
    { dir: path.join(HERE, 'reports/functional'), suite: 'ST', excludeDirs: [] },
    { dir: path.join(HERE, 'reports/regression'), suite: '回归', excludeDirs: [] },
    ...versionRootDirs(HERE, project()).map(x => ({ dir: x.dir, suite: '版本', excludeDirs: x.excludeDirs })),
  ];
  for (const { dir, suite, excludeDirs } of roots) {
    if (!fs.existsSync(dir)) continue;
    const walk = (d) => {
      for (const n of fs.readdirSync(d)) {
        if (excludeDirs.includes(n)) continue;
        const f = path.join(d, n);
        if (fs.statSync(f).isDirectory()) walk(f);
        else if (n === 'manifest.json') ingest(f, suite);
      }
    };
    const ingest = (f, suiteName) => {
      let m; try { m = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return; }
      const sha = ((m.commits || {}).backend || {}).sha || (m.backend || {}).sha || '';
      if (!sha) return;
      for (const c of (m.cases || [])) {
        if (!ids.has(c.case_id)) continue;
        // 该用例显式绑定了脚本时，只收该脚本的执行记录（避免 CM-G2 在作废/发票脚本间串台）
        const bindScript = scriptFilter[c.case_id];
        if (bindScript && m.script && path.basename(m.script) !== bindScript) continue;
        if (!hist.has(sha)) hist.set(sha, { sha, date: m.date || '', suite: new Set(), runs: [] });
        const h = hist.get(sha);
        h.suite.add(suiteName);
        h.runs.push({
          case_id: c.case_id, name: c.name || '', verdict: c.verdict || '',
          layer: c.layer || '', script: m.script || '',
          evidence: path.relative(HERE, path.dirname(f)).replace(/\\/g, '/'),
          assertions: (c.assertions || []).map(a => ({
            name: a.name || '', pass: !!a.pass, expected: a.expected || '',
            actual: String(a.actual || '').slice(0, 300), defect_ref: a.defect_ref || '',
          })),
        });
      }
    };
    walk(dir);
  }
  return [...hist.values()].map(h => ({ ...h, suite: [...h.suite] }))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

// ---- 绑定资产：显式用例ID（回归）+ 关键词命中（YAML/ST）----
function bindAssets(feature, regCases) {
  const assets = loadJson(ASSETS, { assets: {} }).assets;
  const bound = [];
  for (const id of feature.bindCases) {
    const rc = regCases.find(c => c.id === id);
    if (rc) bound.push({
      ref: `REG:${id}`, case_id: id, name: rc.name, layer: rc.layer, chain: rc.chain,
      script: rc.script, reuse: `bash tools/ft tools/regression/run_core_regression.mjs --chain=${rc.chain.startsWith('chain_') ? rc.chain.slice(6) : rc.chain === 'cross_checks' ? 'X' : rc.chain === 'ui_layer_cases' ? 'UI' : 'ALL'}`,
      api: rc.api, source: rc.source,
    });
  }
  // 显式绑定：按 case_id 或「脚本#case_id」精确匹配（跨脚本同名用后者限定）
  const refs = feature.bindRefs || [];
  const refSet = new Set(refs.map(r => r.includes('#') ? r.split('#')[1] : r));
  const kws = feature.keywords || [];
  const already = new Set(bound.map(b => String(b.case_id)));
  for (const [aid, a] of Object.entries(assets)) {
    const cid = a.case_id || a.id;
    const scriptBase = path.basename(a.script || '');
    const nameHay = [a.name, a.short].join(' ').toLowerCase();
    const byId = refSet.has(cid) || refSet.has(aid) || refSet.has(aid.replace(/^ST:/, ''));
    const byScript = refs.some(r => r.includes('#') && {
      s: r.split('#')[0], c: r.split('#')[1],
    }.s && ({ s: r.split('#')[0], c: r.split('#')[1] }).s === scriptBase && ({ s: r.split('#')[0], c: r.split('#')[1] }).c === cid);
    const explicit = byId || byScript;
    // 非可执行的 YAML 用例只有显式绑定才收（如 API-PAY-061/062），避免关键词误挂
    if (!explicit && a.origin === 'yaml' && !a.executable) continue;
    // 关键词只命中名称/短名，且必须高区分度（长度≥3），不走 api/route 泛化
    const hitKw = kws.some(k => String(k).length >= 3 && nameHay.includes(String(k).toLowerCase()));
    if (!explicit && !hitKw) continue;
    // 带脚本限定的引用：其它脚本的同名用例不得被关键词吸入
    if (!byScript && refs.some(r => r.includes('#') && r.split('#')[1] === cid)) continue;
    if (already.has(String(cid)) && !explicit) continue;
    already.add(String(cid));
    bound.push({
      ref: a.origin === 'st' ? `ST:${aid}` : `YAML:${aid}`, case_id: cid,
      name: a.name, layer: a.layer, script: a.script || '', file: a.file || '',
      executable: a.origin !== 'yaml' || !!a.executable,
      reuse: a.executable === false ? '# 用例库仅有定义、run.py 无 exec：按接口手写请求，非直接复用入口' : (a.reuse || ''),
      api: a.api || (a.routes || []).join('; '), source: a.source || '',
      hit: explicit ? 'explicit' : 'name_keyword',
    });
  }
  return bound;
}

export function build() {
  const regCases = suiteCases();
  const features = {};
  for (const f of CATALOG) {
    const bound = bindAssets(f, regCases);
    const ids = [...new Set(bound.map(b => b.case_id).filter(Boolean))];
    // 显式带脚本限定的绑定 -> 历史收集脚本过滤表
    const scriptFilter = {};
    for (const r of (f.bindRefs || [])) if (r.includes('#')) {
      const [s, c] = r.split('#'); scriptFilter[c] = s;
    }
    const history = collectHistory(f.bindCases, ids, scriptFilter);
    const reuse = [...new Set([...(f.manual_reuse ? [f.manual_reuse] : []), ...bound.map(b => b.reuse).filter(Boolean)])];
    features[f.id] = {
      id: f.id, legacy_id: f.legacy_id || '', system: f.system || 'CTRM',
      name: f.name, domain: f.domain, aliases: f.aliases,
      keywords: f.keywords, routes: f.routes || [], manual_reuse: f.manual_reuse || '',
      bound_cases: bound, bound_case_ids: ids,
      reuse_commands: reuse,
      history,
      history_versions: history.map(h => h.sha),
      updated_at: new Date().toISOString(),
    };
  }
  const bySystem = {};
  for (const f of Object.values(features)) bySystem[f.system] = (bySystem[f.system] || 0) + 1;
  const systems = {};
  for (const [name, desc] of Object.entries(SYSTEMS)) {
    systems[name] = { desc, feature_count: bySystem[name] || 0 };
  }
  const out = {
    updated_at: new Date().toISOString(),
    naming_rule: 'FC-<系统>-<域>-<序号>；FC=功能用例固定前缀，系统=被测系统英文缩写（仅 CTRM/YCT，用户确认的两个系统），域=该系统内业务域英文名前两位大写（CT合同/FD资金/DL提货/PR点价/IV发票/CU客户/PY收付），序号=系统+域内两位流水号01起；跨系统功能不得混入其它系统，legacy_id 仅作旧编号兼容，编号不随脚本/文件名变化',
    summary: {
      features: Object.keys(features).length,
      total_bound: Object.values(features).reduce((n, f) => n + f.bound_cases.length, 0),
      with_history: Object.values(features).filter(f => f.history.length).length,
      by_system: bySystem,
    },
    systems,
    features,
  };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
  return out;
}

// ---- 查询 ----
const pad = (s, w) => String(s == null ? '' : s).slice(0, w).padEnd(w);
const store = () => loadJson(OUT, { features: {} });
const resolve = (kw) => {
  const db = store();
  if (db.features[kw]) return db.features[kw];
  const k = String(kw || '').toLowerCase();
  return Object.values(db.features).find(f =>
    (f.legacy_id && f.legacy_id.toLowerCase() === k) ||
    f.name.toLowerCase().includes(k) || f.aliases.some(a => a.toLowerCase().includes(k)) ||
    f.keywords.some(x => k.includes(String(x).toLowerCase())) ||
    f.bound_cases.some(b => String(b.case_id).toLowerCase() === k)) || null;
};
const search = (kw) => {
  const db = store();
  if (!kw) return Object.values(db.features);
  const words = kw.toLowerCase().split(/\s+/).filter(Boolean);
  return Object.values(db.features).filter(f => {
    const hay = [f.id, f.legacy_id, f.system, f.name, ...f.aliases, ...f.keywords, ...f.routes,
      ...f.bound_cases.flatMap(b => [b.case_id, b.name, b.api, b.script])].join(' ').toLowerCase();
    return words.every(w => hay.includes(w));
  });
};

// ---- 版本对比：同一功能两版本逐断言对齐 ----
export function diff(featureId, shaA, shaB) {
  const f = resolve(featureId);
  if (!f) return { error: `未找到功能: ${featureId}` };
  const a = f.history.find(h => h.sha === shaA), b = f.history.find(h => h.sha === shaB);
  if (!a || !b) return { error: `版本证据不足：${!a ? shaA : ''} ${!b ? shaB : ''}（可选版本: ${f.history_versions.join(', ')}）` };

  // 同名 case_id 可能来自不同脚本（如 CM-G2 既在发票脚本也在作废脚本），按脚本隔离避免串台
  const caseMap = (h) => {
    const m = new Map();
    for (const r of h.runs) {
      const key = r.script ? `${r.script}#${r.case_id}` : r.case_id;
      if (!m.has(key)) m.set(key, { case_id: key, display: r.case_id, name: r.name, script: r.script || '', verdict: r.verdict, assertions: new Map() });
      const e = m.get(key);
      if (r.verdict === 'FAIL' || e.verdict !== 'FAIL') e.verdict = r.verdict;
      for (const as of r.assertions) e.assertions.set(as.name, as);
    }
    return m;
  };
  const ma = caseMap(a), mb = caseMap(b);
  const caseIds = [...new Set([...ma.keys(), ...mb.keys()])];
  const cases = caseIds.map(cid => {
    const ca = ma.get(cid), cb = mb.get(cid);
    const names = [...new Set([...(ca ? ca.assertions.keys() : []), ...(cb ? cb.assertions.keys() : [])])];
    const assertions = names.map(n => {
      const x = ca && ca.assertions.get(n), y = cb && cb.assertions.get(n);
      let change = 'stable';
      if (!x) change = 'added';
      else if (!y) change = 'removed';
      else if (x.pass !== y.pass) change = y.pass ? 'fixed' : 'regressed';
      else if (x.expected !== y.expected) change = 'expected_changed';
      return { name: n, change, before: x ? { pass: x.pass, expected: x.expected, actual: x.actual } : null,
        after: y ? { pass: y.pass, expected: y.expected, actual: y.actual } : null };
    });
    return {
      case_id: cid, display: (cb || ca).display, script: (cb || ca).script, name: (cb || ca).name,
      verdict_before: ca ? ca.verdict : 'N/A', verdict_after: cb ? cb.verdict : 'N/A',
      assertions,
    };
  });
  const regressed = cases.flatMap(c => c.assertions.filter(a => a.change === 'regressed' || a.change === 'removed').map(a => `${c.display}/${a.name}`));
  const failed = cases.filter(c => c.verdict_after === 'FAIL').map(c => c.display);
  const defects = cases.flatMap(c => c.assertions.filter(a => a.after && a.after.defect_ref).map(a => a.after.defect_ref));
  const verdict = regressed.length || failed.length ? 'NO' : 'YES';
  return {
    feature: { id: f.id, name: f.name }, versions: { before: shaA, after: shaB },
    evidence: { before: (a.runs[0] || {}).evidence || '', after: (b.runs[0] || {}).evidence || '' },
    cases, summary: {
      cases: cases.length, assertions: cases.reduce((n, c) => n + c.assertions.length, 0),
      regressed: regressed.length, new_fail: failed.length, defects: [...new Set(defects)],
    },
    meets_requirement: verdict,
    conclusion: verdict === 'YES'
      ? `功能「${f.name}」在 ${shaA}→${shaB} 断言口径保持，无回归，符合需求（DEFECT 为已知问题，单独跟踪）。`
      : `功能「${f.name}」在 ${shaA}→${shaB} 出现回归/失败：${[...regressed, ...failed.map(x => x + ' 判定FAIL')].join('；')}，不符合需求。`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'build') {
    const o = build();
    console.log(`功能用例库重建：${o.summary.features} 个功能 / ${o.summary.total_bound} 条绑定用例 / ${o.summary.with_history} 个有历史版本 → ${OUT}`);
  } else if (cmd === 'list') {
    const r = search(rest.join(' '));
    console.log(`共 ${r.length} 个功能\n` + [
      `${pad('ID', 18)} ${pad('系统', 7)} ${pad('功能名', 22)} ${pad('域', 10)} ${pad('绑定', 6)} ${pad('版本', 6)} 复用命令`,
      ...r.map(f => `${pad(f.id, 18)} ${pad(f.system, 7)} ${pad(f.name, 22)} ${pad(f.domain, 10)} ${pad(f.bound_cases.length, 6)} ${pad(f.history.length, 6)} ${f.reuse_commands[0] || '-'}`),
    ].join('\n'));
  } else if (cmd === 'show') {
    const f = resolve(rest[0]);
    if (!f) { console.log('未找到功能: ' + rest[0]); process.exitCode = 2; }
    else console.log(JSON.stringify(f, null, 2));
  } else if (cmd === 'match') {
    const r = search(rest.join(' '));
    console.log(`匹配 ${r.length} 个功能\n` + [
      `${pad('ID', 18)} ${pad('系统', 7)} ${pad('功能名', 22)} ${pad('别名', 30)} 绑定用例`,
      ...r.map(f => `${pad(f.id, 18)} ${pad(f.system, 7)} ${pad(f.name, 22)} ${pad(f.aliases.join('/'), 30)} ${f.bound_case_ids.join(',')}`),
    ].join('\n'));
  } else if (cmd === 'run') {
    const f = resolve(rest[0]);
    if (!f) { console.log('未找到功能: ' + rest[0]); process.exitCode = 2; }
    else {
      console.log(`# ${f.id} [${f.system}/${f.domain}] ${f.name} — 复用命令`);
      for (const c of f.reuse_commands) console.log(c);
      for (const b of f.bound_cases) {
        if (b.reuse && f.reuse_commands.includes(b.reuse)) continue;
        console.log(`# ${b.case_id} ${b.name} [${b.layer}]\n${b.reuse || '# 无自动入口: ' + (b.script || b.file)}`);
      }
    }
  } else if (cmd === 'diff') {
    const r = diff(rest[0], rest[1], rest[2]);
    if (r.error) { console.log(r.error); process.exitCode = 2; }
    else {
      console.log(`# ${r.feature.id} ${r.feature.name} 版本对比 ${r.versions.before} → ${r.versions.after}`);
      console.log(`证据: ${r.evidence.before} → ${r.evidence.after}`);
      for (const c of r.cases) {
        console.log(`\n[${c.display}${c.script ? ' @ ' + c.script.split('/').pop() : ''}] ${c.name}  ${c.verdict_before} → ${c.verdict_after}`);
        for (const a of c.assertions) {
          const mark = { stable: '=', fixed: '↑', regressed: '↓', added: '+', removed: '-', expected_changed: '~' }[a.change];
          console.log(`  ${mark} ${a.name}  ${a.before ? a.before.pass : '-'} → ${a.after ? a.after.pass : '-'}`);
          if (a.change === 'regressed') console.log(`     期望: ${a.before.expected}\n     之前: ${a.before.actual}\n     现在: ${a.after.actual}`);
        }
      }
      console.log(`\n汇总: ${r.summary.cases} 用例 / ${r.summary.assertions} 断言 / 回归 ${r.summary.regressed} / 新增FAIL ${r.summary.new_fail}`);
      console.log(`符合需求: ${r.meets_requirement}\n${r.conclusion}`);
    }
  } else {
    console.log('用法: build | list [过滤] | show <FC-ID> | match <关键词> | run <FC-ID> | diff <FC-ID> <shaA> <shaB>');
    process.exitCode = 2;
  }
}
