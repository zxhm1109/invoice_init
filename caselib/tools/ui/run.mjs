// UI 用例脚本库统一入口
// 用法：bash tools/ft tools/ui/run.mjs [--only=UI-CT-PUR-FIXED] [--list] [--out=<dir>] [--parallel=N] [--resume]
// 并行模式（--parallel=N，默认读 AITF_UI_PARALLEL，=1 串行）：
//   按模块分片派生 N 个独立 worker 进程（各自浏览器+DB 连接+独立输出目录），
//   同模块用例固定在同一 worker 内串行执行，避免共享业务数据竞争污染证据；
//   父进程合并各 worker 的 evidence/ui/审计文件并重建 manifest，证据链与串行模式完全一致。
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { Suite } from './lib/suite.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const argv = process.argv.slice(2);
const arg = (k, d) => {
  const eq = argv.find(a => a.startsWith(k + '='));
  if (eq) return eq.slice(k.length + 1);
  const i = argv.indexOf(k);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};
const only = arg('--only', '');
const out = arg('--out', '');
const casesArg = arg('--cases', 'cases');
const resume = argv.includes('--resume');
const isWorker = argv.includes('--worker');
const parallel = Math.max(1, parseInt(arg('--parallel', process.env.AITF_UI_PARALLEL || '1'), 10) || 1);

// 项目身份硬校验：海天档严禁加载 ERP / 甲农用例，严禁任何 ERP 写动作
// 串台硬拦截：只要加载 cases-haitian，无论默认 activeProfile 是什么，必须显式 haitian-full 档
const { profileName, cfg, dbOptions, webBase, apiBase } = await import('../lib/config.mjs');
const prof = profileName();
const conf = cfg();
if (/cases-haitian($|[\\/])/.test(casesArg) || conf.project === 'haitian') {
  if (prof !== 'haitian-full') throw new Error(`海天 UI 套件必须使用 haitian-full 档，当前=${prof}（请设置 CASELIB_PROFILE=haitian-full）`);
  if (conf.project !== 'haitian') throw new Error(`haitian-full 档项目身份异常：project=${conf.project}`);
  if (conf.layers?.erp || conf.systems?.ERP?.enabled) throw new Error('海天项目未对接 ERP，layers.erp/systems.ERP 必须关闭');
  if (dbOptions().database !== 'haitian-ctrm') throw new Error(`海天 UI 套件数据库必须为 haitian-ctrm，当前=${dbOptions().database}`);
  if (!/ai-xinke\.com/.test(webBase()) || !/ai-xinke\.com/.test(apiBase())) {
    throw new Error(`海天 UI 套件必须指向 ai-xinke.com，当前 web=${webBase()} api=${apiBase()}`);
  }
  if (!/cases-haitian($|[\\/])/.test(casesArg)) throw new Error(`海天 UI 套件只能加载 cases-haitian，当前=${casesArg}`);
}

const casesDir = path.isAbsolute(casesArg) ? casesArg : path.join(HERE, casesArg);
const defs = [];
for (const f of fs.readdirSync(casesDir).filter(x => x.endsWith('.mjs')).sort()) {
  const mod = await import('file://' + path.join(casesDir, f).replace(/\\/g, '/'));
  defs.push(...(mod.cases || []));
}

if (argv.includes('--list')) {
  console.log(`UI 用例脚本库：${defs.length} 条`);
  for (const d of defs) console.log(`  ${d.id.padEnd(20)} ${d.feature.padEnd(16)} ${d.name}`);
  process.exit(0);
}

// 选中的用例（与 Suite.runAll 的 --only 过滤一致）
const picked = only ? defs.filter(d => only.split(',').includes(d.id) || only.split(',').includes(d.feature)) : defs;
if (!picked.length) throw new Error('未选中任何 UI 用例: ' + only);

// —— 并行模式：按模块分片 + N worker 进程 + 父进程合并（worker 自身以 --worker 串行执行）——
if (parallel > 1 && !isWorker) {
  const outRoot = out || path.join('reports', 'ui', `haitian-ui-suite-par-${Date.now().toString(36).toUpperCase()}`);
  fs.mkdirSync(outRoot, { recursive: true });
  // 断点续跑：已完整落盘证据的用例不参与分片，直接沿用（严禁跨轮次/跨目录复用）
  const pending = [];
  const reusedCount = { n: 0 };
  if (resume) {
    const evRoot = path.join(outRoot, 'evidence');
    for (const d of picked) {
      const p = path.join(evRoot, `${d.id}.json`);
      if (!fs.existsSync(p)) { pending.push(d); continue; }
      try {
        const rec = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (rec?.case_id === d.id && rec.started_at && rec.finished_at && Array.isArray(rec.assertions)) { reusedCount.n++; continue; }
      } catch { /* 损坏则重跑 */ }
      pending.push(d);
    }
    console.log(`[parallel/resume] 沿用已完成真实证据 ${reusedCount.n}/${picked.length} 条，待执行 ${pending.length} 条`);
  } else {
    pending.push(...picked);
  }
  // 读写分离分片：写类用例（结构化步骤含按钮=真实业务动作）按模块分组串行（同模块固定同 worker，
  // 避免共享表快照对比/最新单号提取被并发写污染）；读类用例（纯查询观测，无按钮）可跨 worker 并行。
  const isWrite = (d) => {
    const yf = path.join(path.resolve(casesDir, '..', '..', '..', '..', 'knowledge-haitian'), 'cases/formal', `${d.id}.yaml`);
    if (fs.existsSync(yf)) {
      const t = fs.readFileSync(yf, 'utf8');
      return /buttons:\s*\[[^\]]+\]/.test(t);
    }
    return true; // 无法判定时按写类处理（保守串行）
  };
  const writeCases = [], readCases = [];
  for (const d of pending) (isWrite(d) ? writeCases : readCases).push(d);
  const byMod = new Map();
  for (const d of writeCases) {
    const m = d.module || d.feature || 'NA';
    if (!byMod.has(m)) byMod.set(m, []);
    byMod.get(m).push(d);
  }
  const groups = [...byMod.values()].sort((a, b) => b.length - a.length);
  const shards = Array.from({ length: parallel }, () => []);
  const shardLoad = new Array(parallel).fill(0);
  for (const g of groups) {
    const i = shardLoad.indexOf(Math.min(...shardLoad));
    shards[i].push(...g);
    shardLoad[i] += g.length;
  }
  // 读类用例均匀追加到各 worker（不与同 worker 写用例竞争写库）
  readCases.forEach((d, k) => shards[k % parallel].push(d));
  const nonEmpty = shards.map((s, i) => ({ i, ids: s.map(d => d.id) })).filter(s => s.ids.length);
  console.log(`[parallel] workers=${nonEmpty.length}/${parallel} 写类=${writeCases.length} 读类=${readCases.length} 分片=${JSON.stringify(nonEmpty.map(s => s.ids.length))}`);

  const workerDirs = [];
  for (const s of nonEmpty) {
    const wdir = path.join(outRoot, `__w${s.i}`);
    fs.mkdirSync(wdir, { recursive: true });
    // 将父目录中本分片已存在的同轮证据预置到 worker 目录（--resume 只看自己目录）
    const evSrc = path.join(outRoot, 'evidence');
    const uiSrc = path.join(outRoot, 'ui');
    for (const id of s.ids) {
      for (const [srcDir, tag] of [[evSrc, 'evidence'], [uiSrc, 'ui']]) {
        const src = path.join(srcDir, `${id}.json`);
        if (fs.existsSync(src)) { fs.mkdirSync(path.join(wdir, tag), { recursive: true }); fs.copyFileSync(src, path.join(wdir, tag, `${id}.json`)); }
        const png = path.join(uiSrc, `${id}.png`);
        if (fs.existsSync(png)) { fs.mkdirSync(path.join(wdir, 'ui'), { recursive: true }); fs.copyFileSync(png, path.join(wdir, 'ui', `${id}.png`)); }
      }
    }
    workerDirs.push({ s, wdir });
  }

  const runWorker = ({ s, wdir }) => new Promise((resolve) => {
    const args = [path.join(HERE, 'run.mjs'), `--cases=${casesArg}`, `--only=${s.ids.join(',')}`, `--out=${wdir}`, '--parallel=1', '--worker'];
    if (resume) args.push('--resume');
    const child = spawn(process.execPath, args, { cwd: process.cwd(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    child.stdout.on('data', d => { tail += String(d); if (tail.length > 8000) tail = tail.slice(-4000); });
    child.stderr.on('data', d => { tail += String(d); if (tail.length > 12000) tail = tail.slice(-6000); });
    child.on('close', code => resolve({ s, wdir, code, tail }));
  });
  const results = await Promise.all(nonEmpty.map((s, k) => {
    // 分片数可能多于/少于 workerDirs，按 k 对齐
    const wd = workerDirs.find(w => w.s.i === s.i) || workerDirs[k];
    return runWorker(wd);
  }));

  // —— 合并：复制 evidence/ui/审计文件到 outRoot，按主定义顺序重建 manifest ——
  const recs = new Map();
  for (const r of results) {
    console.log(`[worker${r.s.i}] exit=${r.code}` + (r.code !== 0 ? ` tail=${r.tail.slice(-800)}` : ''));
    const wm = JSON.parse(fs.readFileSync(path.join(r.wdir, 'manifest.json'), 'utf8'));
    for (const c of wm.cases || []) recs.set(c.case_id, c);
    // 复制全部产物（evidence/*.json、ui/*.png、根级审计 json）
    for (const sub of ['', 'evidence', 'ui']) {
      const sd = path.join(r.wdir, sub);
      if (!fs.existsSync(sd)) continue;
      const td = path.join(outRoot, sub);
      fs.mkdirSync(td, { recursive: true });
      for (const f of fs.readdirSync(sd)) {
        const src = path.join(sd, f);
        if (!fs.statSync(src).isFile()) continue;
        if (sub === '' && /manifest\.json|UI执行报告\.md/.test(f)) continue;
        fs.copyFileSync(src, path.join(td, f));
      }
    }
  }
  // 沿用证据（resume 命中）也并入 manifest
  if (resume) {
    for (const d of picked) {
      if (recs.has(d.id)) continue;
      const p = path.join(outRoot, 'evidence', `${d.id}.json`);
      if (fs.existsSync(p)) { try { recs.set(d.id, JSON.parse(fs.readFileSync(p, 'utf8'))); } catch {} }
    }
  }
  const ordered = picked.map(d => recs.get(d.id)).filter(Boolean);
  const pass = ordered.filter(c => c.verdict === 'PASS').length;
  const fail = ordered.filter(c => c.verdict === 'FAIL').length;
  const blocked = ordered.filter(c => c.verdict === 'BLOCKED').length;
  const manifest = {
    run_id: `haitian-ui-suite-par-${Date.now().toString(36).toUpperCase()}`,
    suite: conf.project === 'haitian' ? 'haitian-ui-suite' : 'ui-case-library',
    generated_at: new Date().toISOString(),
    total: ordered.length, pass, fail, blocked,
    verdict: fail ? 'FAIL' : (blocked ? 'INCOMPLETE' : 'PASS'),
    parallel: { workers: nonEmpty.length, shards: nonEmpty.map(s => s.ids.length), reused: resume ? reusedCount.n : 0 },
    evidence_gate: ordered.map(c => ({
      case_id: c.case_id, verdict: c.verdict, ticket: c.ticket?.code || '', evidenceRef: c.evidenceRef || '',
      evidenceKind: c.evidenceKind || (c.ticket?.code ? 'business-document' : 'no-business-document'),
      screenshot: c.screenshot || '', shot_kind: c.shot_kind, shot_sha256: c.shot_sha256,
      verified: !!(c.ticket?.code && c.screenshot && fs.existsSync(path.join(outRoot, c.screenshot))),
    })),
    cases: ordered,
    environment: {
      profile: prof, project: conf.project, db: dbOptions().database,
      web: webBase(), api: apiBase(), erpEnabled: !!(conf.layers?.erp || conf.systems?.ERP?.enabled),
      casesDir: casesArg,
    },
  };
  fs.writeFileSync(path.join(outRoot, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const md = [
    `# UI 用例脚本库执行报告 · ${manifest.suite}`, '',
    `- 运行编号：${manifest.run_id}｜并行：${manifest.parallel.workers} workers`,
    `- 结论：**${manifest.verdict}** · ${pass}/${manifest.total} PASS · ${fail} FAIL · ${blocked} BLOCKED`,
    '- 证据契约：逐用例真实浏览器截图 + DB 真源测试单号 + 网络留痕', '',
    '| 用例 | 名称 | 结论 | 断言 | 测试单号 | 截图 |', '|---|---|---|---|---|---|',
    ...ordered.map(c => `| ${c.case_id} | ${c.name} | ${c.verdict} | ${c.assertions.filter(a => a.pass).length}/${c.assertions.length} | ${c.ticket?.code || '—'} | ${c.screenshot || '—'} |`),
    '',
  ].join('\n');
  fs.writeFileSync(path.join(outRoot, 'UI执行报告.md'), md);
  console.log(`\n[parallel 合并完成] ${manifest.verdict} ${pass}/${ordered.length} · workers=${nonEmpty.length} · 证据目录: ${outRoot}`);
  console.log(`[ENV] profile=${prof} project=${conf.project} db=${dbOptions().database} web=${webBase()} api=${apiBase()} erp=${!!(conf.layers?.erp || conf.systems?.ERP?.enabled)} cases=${casesArg}`);
  process.exit(fail > 0 ? 1 : 0);
}

// —— 串行模式（worker 或 parallel=1）——
const suite = new Suite({ name: conf.project === 'haitian' ? 'haitian-ui-suite' : 'ui-case-library', out: out || undefined });
const report = await suite.runAll(picked, '', { resume });
// 环境身份固化进 manifest，报告与复核可直接核验被测对象，杜绝跨项目串台
const mf = path.join(suite.out, 'manifest.json');
if (fs.existsSync(mf)) {
  const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
  m.environment = {
    profile: prof, project: conf.project, db: dbOptions().database,
    web: webBase(), api: apiBase(), erpEnabled: !!(conf.layers?.erp || conf.systems?.ERP?.enabled),
    casesDir: casesArg,
  };
  fs.writeFileSync(mf, JSON.stringify(m, null, 2));
}
console.log(`[ENV] profile=${prof} project=${conf.project} db=${dbOptions().database} web=${webBase()} api=${apiBase()} erp=${!!(conf.layers?.erp || conf.systems?.ERP?.enabled)} cases=${casesArg}`);
process.exit(report.fail > 0 ? 1 : 0);
