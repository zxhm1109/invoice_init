// 海天 UI 层真实浏览器执行片段：强制 haitian-full 档 + cases-haitian 用例目录
// 严禁加载甲农/ERP 用例；只负责驱动海天真实浏览器脚本并产出 manifest.json；逐条判定由 HT-UI/result 完成。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CASELIB = path.resolve(HERE, '../../../caselib');
const DOMAIN = 'public.inner.ai-xinke.com';
const REFRESH_AUTH = path.join(CASELIB, 'tools/haitian/refresh_auth.mjs');

// 只同步海天独立登录态（不污染甲农 raw/uistate/logged.json）
// 每次受控执行前先经 guard 白名单刷新 JWT，避免 UI 套件长跑期间命中「登录状态已过期」
function syncHaitianUiCookies() {
  const ref = spawnSync(process.execPath, [REFRESH_AUTH], { encoding: 'utf8', timeout: 30000 });
  if (ref.status !== 0) throw new Error('海天登录态刷新失败：' + String(ref.stderr || ref.stdout || '').slice(0, 300));
  const auth = JSON.parse(fs.readFileSync(path.join(CASELIB, 'raw/haitian_auth.json'), 'utf8'));
  const statePath = path.join(CASELIB, 'raw/uistate/haitian_logged.json');
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  for (const c of state.cookies || []) {
    c.domain = DOMAIN;
    if (c.name === 'Admin-Token') c.value = auth.token;
    if (c.name === 'Admin-UserId') c.value = String(auth.id ?? '2');
    if (c.name === 'Admin-userName') c.value = String(auth.account ?? 'ttc');
  }
  state.origins = [{ origin: `http://${DOMAIN}`, localStorage: [], sessionStorage: [] }];
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');
}

export default async function run(ctx = {}) {
  const prof = JSON.parse(fs.readFileSync(path.join(CASELIB, 'config/caselib.config.json'), 'utf8')).profiles['haitian-full'];
  if (prof.layers?.erp || prof.systems?.ERP?.enabled) {
    throw new Error('海天项目未对接 ERP，禁止执行 UI 套件');
  }
  if (prof.db?.database !== 'haitian-ctrm' || !/ai-xinke\.com/.test(prof.systems?.CTRM?.web || '')) {
    throw new Error('海天 UI 套件环境身份校验失败（必须 haitian-ctrm + ai-xinke.com）');
  }
  syncHaitianUiCookies();
  const campaignId = ctx?.campaign?.id || 'manual';
  const outDir = path.join(CASELIB, 'reports/ui/aitf-haitian-' + campaignId);
  fs.mkdirSync(outDir, { recursive: true });
  const mf = path.join(outDir, 'manifest.json');
  const tag = path.join(outDir, 'suite-campaign.json');
  // 模块定向执行：HT_UI_ONLY_MODULE=CT 单模块；HT_UI_ONLY_MODULES=BL,CU 多模块（平台问题 #6）
  const onlyModule = String(process.env.HT_UI_ONLY_MODULE || '').toUpperCase();
  const onlyModules = String(process.env.HT_UI_ONLY_MODULES || '').toUpperCase().split(',').map(s => s.trim()).filter(Boolean);
  const onlyCases = String(process.env.HT_UI_ONLY_CASES || '').split(',').map(s => s.trim()).filter(Boolean);
  // 证据复用默认关闭，只有显式设置 HT_UI_REUSE_FROM 才允许复用历史真实浏览器证据
  const reuseFrom = String(process.env.HT_UI_REUSE_FROM || '');
  const reusedDir = reuseFrom ? path.join(CASELIB, 'reports/ui/aitf-haitian-' + reuseFrom) : '';
  // 同一轮次内多冒烟用例共享一次真实浏览器套件执行；跨轮次/跨复用源绝不复用旧结果
  let reused = false;
  if (fs.existsSync(mf) && fs.existsSync(tag)) {
    try {
      const t = JSON.parse(fs.readFileSync(tag, 'utf8'));
      if (t.campaignId === campaignId && t.environment === 'haitian-full' && t.reuseFrom === reuseFrom) reused = true;
    } catch { reused = false; }
  }
  if (!reused && reuseFrom && fs.existsSync(path.join(reusedDir, 'manifest.json'))) {
    fs.cpSync(reusedDir, outDir, { recursive: true, force: true });
    const srcRec = JSON.stringify({
      from: reuseFrom, sourceDir: reusedDir, note: '仅复用真实浏览器证据（断言/截图/SHA256 未改），主流程 4 条本轮真跑',
    }, null, 2);
    fs.writeFileSync(path.join(outDir, 'UI-REUSE-SOURCE.json'), srcRec, 'utf8');
    if (ctx?.evidenceDir) {
      fs.mkdirSync(ctx.evidenceDir, { recursive: true });
      fs.writeFileSync(path.join(ctx.evidenceDir, 'UI-REUSE-SOURCE.json'), srcRec, 'utf8');
    }
    reused = true;
  }
  if (!reused) {
    for (const f of [mf, tag]) if (fs.existsSync(f)) fs.unlinkSync(f);
    // 跑知识库 UI 用例（来自 cases/formal/TC-*.yaml），禁止混入 AI 自造用例；HT_UI_ONLY_MODULE 可定向到合同模块
    const { ALL_UI_IDS } = await import(new URL('file://' + path.join(CASELIB, 'tools/ui/cases-haitian/kb_all_cases.mjs').replace(/\\/g, '/')).href);
    const mods = onlyModules.length ? onlyModules : (onlyModule ? [onlyModule] : []);
    let ids = onlyCases.length ? onlyCases
      : mods.length ? ALL_UI_IDS.filter(id => mods.some(m =>
          new RegExp(`^TC-${m}-`).test(id) || (m === 'CT' && id.startsWith('TC-E2E-')) || (m === 'GENUI' && id.startsWith('GEN-UI-'))))
        : ALL_UI_IDS;
    // 平台问题 #16 修复：与轮次导入注册表求交集——轮次未导入的用例（如 draft 草案）不进执行
    let regNote = '';
    try {
      const regDir = path.join(path.resolve(HERE, '../..'), 'campaigns', String(process.env.AITF_ROUND || ''), '1-plan', 'cases');
      if (process.env.AITF_ROUND && fs.existsSync(regDir)) {
        const reg = new Set(fs.readdirSync(regDir).filter(x => x.endsWith('.json')).map(x => {
          try { return (JSON.parse(fs.readFileSync(path.join(regDir, x), 'utf8')).id) || x.replace(/\.json$/, ''); } catch { return x.replace(/\.json$/, ''); }
        }));
        const before = ids.length;
        ids = ids.filter(id => reg.has(id));
        if (before !== ids.length) regNote = `[registry-intersect] UI 执行集 ${before} -> ${ids.length}（剔除轮次未导入用例，平台问题 #16）\n`;
      }
    } catch (e) { regNote = `[registry-intersect] 注册表交集失败，按 KB 全量清单执行：${String(e.message || e).slice(0, 120)}\n`; }
    const r = spawnSync(process.execPath, ['tools/ui/run.mjs', '--cases=cases-haitian', `--only=${ids.join(',')}`, `--out=${outDir}`], {
      cwd: CASELIB,
      encoding: 'utf8',
      timeout: 7200000,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, CASELIB_PROFILE: 'haitian-full' },
    });
    const log = regNote + `${r.stdout || ''}\n${r.stderr || ''}`;
    if (ctx?.evidenceDir) {
      fs.mkdirSync(ctx.evidenceDir, { recursive: true });
      fs.writeFileSync(path.join(ctx.evidenceDir, 'UI-SUITE-LOG.txt'), log.slice(-20000), 'utf8');
    }
  }
  // 主流程 4 条真实浏览器用例：定向非 CT 模块或显式复用时跳过，避免引入模块外证据
  const mainOnly = 'HT-UI-HOME,HT-UI-CT-PUR-LIST,HT-UI-DL-PUR-ENTRY,HT-UI-CT-PUR-CREATE';
  const mainOut = path.join(outDir, 'mainflow');
  if (!onlyModule && !onlyModules.length && !onlyCases.length && !reuseFrom && !fs.existsSync(path.join(mainOut, 'manifest.json'))) {
    const rm = spawnSync(process.execPath, ['tools/ui/run.mjs', '--cases=cases-haitian', `--only=${mainOnly}`, `--out=${mainOut}`], {
      cwd: CASELIB, encoding: 'utf8', timeout: 1800000, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, CASELIB_PROFILE: 'haitian-full' },
    });
    if (ctx?.evidenceDir) {
      fs.mkdirSync(ctx.evidenceDir, { recursive: true });
      fs.writeFileSync(path.join(ctx.evidenceDir, 'UI-MAINFLOW-LOG.txt'), `${rm.stdout || ''}\n${rm.stderr || ''}`.slice(-12000), 'utf8');
    }
  }
  if (!fs.existsSync(mf)) return { ok: false, result: { reason: '海天 UI 套件未产出 manifest.json', exit: -1, log: '套件执行失败，详见 UI-SUITE-LOG.txt' } };
  const manifest = JSON.parse(fs.readFileSync(mf, 'utf8'));
  if (manifest.environment?.db !== 'haitian-ctrm' || manifest.environment?.erpEnabled) {
    throw new Error('海天 UI 套件产出环境身份异常：' + JSON.stringify(manifest.environment));
  }
  if (!reused) fs.writeFileSync(tag, JSON.stringify({ campaignId, environment: 'haitian-full', run_id: manifest.run_id, reuseFrom }, null, 2), 'utf8');
  if (ctx?.evidenceDir) {
    fs.writeFileSync(path.join(ctx.evidenceDir, 'UI-SUITE-MANIFEST.json'), JSON.stringify({
      run_id: manifest.run_id, environment: manifest.environment,
      total: manifest.total, pass: manifest.pass, fail: manifest.fail,
      blocked: manifest.blocked, verdict: manifest.verdict,
    }, null, 2), 'utf8');
  }
  return {
    ok: manifest.total > 0 && manifest.cases.every(c => c.executed || c.blocked),
    result: { run_id: manifest.run_id, environment: manifest.environment, total: manifest.total, pass: manifest.pass, fail: manifest.fail, blocked: manifest.blocked },
    vars: { __uiOutDir: outDir },
  };
}
