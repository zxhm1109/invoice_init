#!/usr/bin/env node
// ============================================================================
// QA 统一命令入口（2026-12-08 全面脚本化改造）
//   目标：模型对这套体系只记一条命令族，机械动作全部下落成脚本，不再手工 git/ls/cat/mysql。
// 用法：bash tools/ft tools/qa.mjs <子命令> [参数...]
//
//   status              一屏看全：双仓库+未测提交+环境体检+最近各层运行+资产规模+文档自检
//   env                 环境体检（token 余期/API/DB/提货池/UI态/Chrome/ERP/日志凭据）→ reports/env/
//   commits [opts]      提交盘点（fetch+今日/区间+未测比对+diff 三层信号）→ reports/commits/
//   history [opts]      历史运行索引+基线偏移+缺报告孤儿 → reports/history/
//   cases   <args>      统一用例资产库 build|list|match|show|link
//   features <args>     功能用例库 build|list|match|show|run|diff
//   registry <args>     ST 用例注册表 build|list|match
//   scaffold <args>     生成新的 ST 脚本骨架（只填用例体）
//   run [opts]          版本测试统一入口（UT→ST→回归串行）
//   campaign <sub>      规范流程闸门：new/status/review/approve/reject/guard/run
//                       （需求分析→方案用例→人工审核→执行→报告审核，无确认记录不许执行）
//   seed [opts]         ERP 造提货单池（销售合同→生效→提货单×N→同步 CTRM）→ reports/erp-seed/
//   approve [opts]      ERP 合同审核（erpwx 待审核 1采购/4销售 → 通过/驳回 → 执行中）→ reports/erp-approve/
//   pitfalls [kw|--list|--show=N]  陷阱库检索
//   selfcheck [--strict]           skill 文档与仓库一致性自检
//   table [opts]        版本测试结果 → Excel 表格（概览/用例清单/断言明细/失败与缺陷/提交盘点/证据与资产）
//   catalog [opts]      测试用例集导出（业务用例/核心链路/接口冒烟/ST/功能覆盖）→ reports/cases/（xlsx + 单文件 html）
//   report              列出最近可打开的报告路径
//   config [list|show|use <名字>|check|path]  环境/账号/仓库配置（切换测试人/被测系统）
//   projects            全局项目注册表 + 当前项目指纹自检（fail-closed）
//   help                本帮助
// ============================================================================
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  HERE as CONFIG_HERE, profileName, summary, validate, loadConfig,
} from './lib/config.mjs';
import { loadProjects, project } from './lib/config.mjs';
import { versionRootDirs } from './lib/report_roots.mjs';
import { checkProjectGuard } from './lib/project_guard.mjs';

const HERE = CONFIG_HERE;
const [cmd, ...args] = process.argv.slice(2);
// 档位透传：qa.mjs --profile=x 之后，所有子脚本继承同一档位
const PROFILE_ARG = (() => { const p = process.argv.slice(2).find(a => a.startsWith('--profile=')); return p ? p.slice(10) : ''; })();
const CHILD_ENV = { ...process.env, MSYS_NO_PATHCONV: '1', MSYS2_ARG_CONV_EXCL: '*', ...(PROFILE_ARG ? { CASELIB_PROFILE: PROFILE_ARG } : {}) };

const MAP = {
  env: ['tools/functional/env_check.mjs'],
  commits: ['tools/functional/scan_commits.mjs'],
  history: ['tools/functional/history_index.mjs'],
  cases: ['tools/functional/case_assets.mjs'],
  features: ['tools/functional/feature_cases.mjs'],
  registry: ['tools/functional/st_case_registry.mjs'],
  modules: ['tools/functional/rebuild_modules.mjs'],
  ui: ['tools/ui/run.mjs'],
  evidence: ['tools/report/evidence_gate.mjs'],
  scaffold: ['tools/functional/scaffold_st.mjs'],
  run: ['tools/functional/run_version_test.mjs'],
  campaign: ['tools/functional/campaign_flow.mjs'],
  seed: ['tools/erp/seed_delivery_pool.mjs'],
  approve: ['tools/erp/contract_approve.mjs'],
  pitfalls: ['tools/functional/pitfalls_search.mjs'],
  selfcheck: ['tools/functional/doc_selfcheck.mjs'],
};

// python 工具（表格导出等）：xlsx 生态在 python 侧（openpyxl），统一从 qa.mjs 走
const PYMAP = {
  table: 'tools/report/version_table.py',
  catalog: 'tools/report/case_catalog.py',
};

// 选一个带 openpyxl 的 python：优先显式 PYTHON，其次探测 python / py -3（换机器常遇到内置解释器缺库）
const pickPython = () => {
  const cands = process.env.PYTHON
    ? [[process.env.PYTHON, []]]
    : (process.platform === 'win32'
      ? [['python', []], ['py', ['-3']], ['python3', []]]
      : [['python3', []], ['python', []]]);
  for (const [exe, pre] of cands) {
    const r = spawnSync(exe, [...pre, '-c', 'import openpyxl'], { encoding: 'utf8' });
    if (r.status === 0) return { exe, pre };
  }
  return null;
};

const runNode = (script, extra = [], quiet = false) => {
  const r = spawnSync(process.execPath, [script, ...extra], {
    cwd: HERE, encoding: 'utf8', timeout: 30 * 60 * 1000, maxBuffer: 30 * 1024 * 1024,
    env: CHILD_ENV,
  });
  const out = (r.stdout || '') + (r.stderr || '');
  if (!quiet) process.stdout.write(out);
  return { status: r.status, out };
};

const json = (rel) => { try { return JSON.parse(fs.readFileSync(path.join(HERE, rel), 'utf8')); } catch { return null; } };
const pad = (s, n) => String(s ?? '').padEnd(n);

if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
  const src = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter(l => !l.startsWith('#!'));
  const out = [];
  let fences = 0;
  for (const line of src) {
    if (!line.startsWith('//')) break;
    const body = line.replace(/^\/\/ ?/, '');
    out.push(body);
    if (/^=+$/.test(body) && ++fences === 2) break;
  }
  console.log(out.join('\n'));
  process.exit(0);
}

if (MAP[cmd]) {
  const r = runNode(MAP[cmd][0], args);
  process.exit(r.status ?? 0);
}

if (PYMAP[cmd]) {
  const picked = pickPython();
  if (!picked) {
    console.error('找不到带 openpyxl 的 python。请先安装：python -m pip install openpyxl');
    console.error('（也可用 PYTHON 环境变量指定解释器）');
    process.exit(2);
  }
  const r = spawnSync(picked.exe, [...picked.pre, PYMAP[cmd], ...args], { cwd: HERE, stdio: 'inherit', env: CHILD_ENV });
  if (r.error) {
    console.error(`执行 python 失败：${r.error.message}`);
    process.exit(2);
  }
  process.exit(r.status ?? 0);
}

// ---------- 配置档位：git 连接 / 系统地址 / 账号密码 / DB / 仓库路径 的统一入口 ----------
if (cmd === 'config') {
  const sub = args[0] || 'show';
  const lc = loadConfig();
  const cfgPath = lc.configPath;
  const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

  if (sub === 'path') { console.log(cfgPath); process.exit(0); }

  if (sub === 'list') {
    console.log(`配置文件：${cfgPath}\n`);
    for (const [name, p] of Object.entries(raw.profiles || {})) {
      const mark = name === lc.profileName ? '●' : '○';
      const sys = Object.entries(p.systems || {}).filter(([, v]) => v.enabled).map(([k]) => k).join('+') || '无';
      const disabled = Object.entries(p.systems || {}).filter(([, v]) => !v.enabled).map(([k]) => k).join('/');
      console.log(`${mark} ${pad(name, 16)} ${p.name || ''}`);
      console.log(`  ${pad('', 16)} 测试人 ${p.tester || '-'} · 系统 ${sys}${disabled ? `（停用 ${disabled}）` : ''} · 层 ${Object.entries(p.layers || {}).filter(([, v]) => v).map(([k]) => k).join('/') || '-'}`);
      if (p.note) console.log(`  ${pad('', 16)} ${p.note}`);
    }
    console.log(`\n切换：bash tools/ft tools/qa.mjs config use <名字>（或单次 --profile=<名字>，或 export CASELIB_PROFILE=<名字>）`);
    process.exit(0);
  }

  if (sub === 'use') {
    const name = args[1];
    if (!name) { console.error(`用法：qa.mjs config use <名字>\n可选：${Object.keys(raw.profiles || {}).join(' / ')}`); process.exit(2); }
    if (!raw.profiles?.[name]) { console.error(`档位 "${name}" 不存在。可选：${Object.keys(raw.profiles || {}).join(' / ')}`); process.exit(2); }
    raw.activeProfile = name;
    fs.writeFileSync(cfgPath, JSON.stringify(raw, null, 2) + '\n');
    console.log(`已切换默认档位 → ${name}（${raw.profiles[name].name || ''}），写入 ${cfgPath}`);
    console.log('注意：单次命令仍可用 --profile=<名字> 覆盖；环境变量 CASELIB_PROFILE 优先级更高。');
    process.exit(0);
  }

  if (sub === 'check') {
    const probs = validate();
    const fails = probs.filter(p => p.level === 'fail');
    console.log(`配置校验 档位 ${lc.profileName}：${fails.length ? 'FAIL' : probs.length ? 'WARN' : 'OK'}（fail ${fails.length} / warn ${probs.length - fails.length}）\n`);
    for (const p of probs) console.log(`${p.level === 'fail' ? 'FAIL' : 'WARN'}  ${pad(p.key, 22)} ${p.msg}`);
    if (!probs.length) console.log('OK    全部字段完整，路径可达');
    process.exit(fails.length ? 1 : 0);
  }

  // show（默认）：脱敏摘要
  const s = summary();
  console.log(`══════ 配置档位 ${s.profile} ══════`);
  console.log(`名称   ${s.name}`);
  console.log(`测试人 ${s.tester}`);
  if (s.note) console.log(`说明   ${s.note}`);
  console.log(`文件   ${s.configPath}`);
  console.log(`执行层 ${Object.entries(s.layers).filter(([, v]) => v).map(([k]) => k).join(' / ')}`);
  console.log('\n系统');
  for (const [k, v] of Object.entries(s.systems)) {
    console.log(`  ${v.enabled ? '●' : '○'} ${pad(k, 6)} ${v.label || ''}`);
    if (v.web) console.log(`      web ${v.web}`);
    if (v.api) console.log(`      api ${v.api}`);
    if (v.auth?.account) console.log(`      账号 ${v.auth.account}${v.auth.password ? ' / 密码 ' + v.auth.password : ''}（${v.auth.mode}）`);
    if (v.note) console.log(`      备注 ${v.note}`);
  }
  console.log('\n仓库（git 连接）');
  for (const r of s.repos) {
    console.log(`  ${r.exists ? '●' : '×'} ${pad(r.name, 14)} ${pad(r.branch || '-', 24)} ${r.path}`);
    if (r.remote) console.log(`      git ${r.remote}`);
  }
  console.log('\n数据库');
  console.log(s.db.enabled === false ? '  （未启用）' : `  ${s.db.database}@${s.db.host}:${s.db.port}  账号 ${s.db.user} / 密码 ${s.db.password}`);
  if (s.erp) console.log(`\nERP\n  ${s.erp.web}\n  api ${s.erp.api || '-'}\n  账号 ${s.erp.account || '-'} / 密码 ${s.erp.password || '-'}`);
  if (s.logs?.host) console.log(`\n日志服务器\n  ${s.logs.host}:${s.logs.port} 账号 ${s.logs.user || '-'}（通道 ${s.logs.channel}）`);
  console.log(`\n运行时\n  Chrome ${s.runtime.chrome}\n  UI 登录态 ${s.runtime.uiStateFile}\n  头模式 ${s.runtime.headless ? 'headless' : 'headed'}`);
  console.log(`\n测试数据口径 ${JSON.stringify(s.data)}`);
  console.log(`\n切换档位：qa.mjs config use <名字> · 单次覆盖：--profile=<名字> · 敏感项可用 CASELIB_* 环境变量覆盖`);
  process.exit(0);
}

if (cmd === 'status') {
  console.log(`══════ 配置档位（${profileName()}）══════`);
  {
    const s = summary();
    console.log(`  ${s.name} · 测试人 ${s.tester || '-'} · 系统 ${Object.entries(s.systems).filter(([, v]) => v.enabled).map(([k]) => k).join('+') || '无'}`);
    console.log(`  仓库 ${s.repos.filter(r => !r.optional).map(r => r.name + '@' + (r.branch || '-')).join(' / ')} · DB ${s.db.enabled === false ? '未启用' : s.db.database + '@' + s.db.host}`);
    console.log(`  切换：bash tools/ft tools/qa.mjs config use <名字> · 查看：qa.mjs config`);
  }
  // 1) 未测提交（离线，不 fetch）
  console.log('\n══════ 提交盘点（离线，需拉远端用 qa.mjs commits）══════');
  runNode('tools/functional/scan_commits.mjs', ['--no-fetch']);

  // 2) 最近运行
  console.log('\n══════ 最近运行（version 层，最近 3 轮）══════');
  runNode('tools/functional/history_index.mjs', ['--n=3', '--layer=version']);

  // 3) 资产规模
  const ca = json('cases/case-assets.json'), fc = json('cases/feature-cases.json'), reg = json('cases/st-case-registry.json');
  console.log('\n══════ 用例资产 ══════');
  if (ca) console.log(`  资产库 ${ca.summary?.total ?? '?'} 条（YAML ${ca.summary?.yaml} / ST ${ca.summary?.st}），关联 ${ca.summary?.linked_pairs} 对`);
  if (fc) console.log(`  功能库 ${fc.summary?.features} 个功能 / ${fc.summary?.total_bound} 条绑定 / ${fc.summary?.with_history} 个有历史版本`);
  if (reg) console.log(`  ST 注册表 ${Object.keys(reg.cases || {}).length} 条可复用用例`);

  // 4) 环境体检（fail/warn 摘要）
  console.log('\n══════ 环境体检 ══════');
  const env = runNode('tools/functional/env_check.mjs', [], true);
  const envLines = env.out.split('\n').filter(l => /^(OK|WARN|FAIL)/.test(l.trim()) || /总体:/.test(l));
  console.log(envLines.map(l => '  ' + l.trim()).join('\n'));

  // 5) 文档自检
  console.log('\n══════ 文档自检 ══════');
  const dc = runNode('tools/functional/doc_selfcheck.mjs', [], true);
  console.log(dc.out.split('\n').filter(l => /结论|断链|未知|过时/.test(l)).map(l => '  ' + l.trim()).join('\n'));
  process.exit(0);
}

if (cmd === 'projects') {
  const reg = loadProjects().projects || {};
  const g = checkProjectGuard();
  console.log(`══════ 全局项目注册表（${Object.keys(reg).length} 个项目）══════`);
  for (const [id, p] of Object.entries(reg)) {
    console.log(`  ${id === g.project ? '●' : '○'} ${pad(id, 10)} ${p.name} · 档位 ${(p.profiles || []).join('/')} · 库 ${p.knowledgeRoot} · DB ${p.db} · 前缀 ${(p.idPrefixes || []).slice(0, 4).join(',')}`);
  }
  console.log('\n══════ 当前项目指纹自检 ══════');
  console.log(`  项目 ${g.project || '未登记'} · 档位 ${g.summary.profile} · 知识库 ${g.summary.knowledgeRoot}`);
  console.log(`  后端 ${g.summary.backend.branch || '-'}@${g.summary.backend.sha || '-'} · 前端 ${g.summary.frontend.branch || '-'}@${g.summary.frontend.sha || '-'} · DB ${g.summary.db || '-'} · API ${g.summary.apiHost || '-'}`);
  for (const e of g.errors) console.log(`  [FAIL] ${e}`);
  for (const w of g.warns) console.log(`  [WARN] ${w}`);
  console.log(`  结论：${g.ok ? 'OK（允许执行）' : 'BLOCK（fail-closed，禁止执行）'}`);
  process.exit(g.ok ? 0 : 3);
}

if (cmd === 'report') {
  const dirs = [];
  const walk = (d, excludes = []) => {
    if (!fs.existsSync(d)) return;
    for (const n of fs.readdirSync(d)) {
      if (excludes.includes(n)) continue;
      const p = path.join(d, n);
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else if (/报告\.html$|report\.html$/.test(n)) dirs.push({ p, m: st.mtimeMs, size: st.size });
    }
  };
  for (const r of versionRootDirs(HERE, project())) walk(r.dir, r.excludeDirs);
  walk(path.join(HERE, 'reports/functional'));
  walk(path.join(HERE, 'reports/regression'));
  dirs.sort((a, b) => b.m - a.m);
  console.log(`最近 ${Math.min(8, dirs.length)} 份报告（新→旧）：\n`);
  for (const d of dirs.slice(0, 8)) console.log(`  ${new Date(d.m).toISOString().slice(0, 16).replace('T', ' ')}  ${pad((d.size / 1024).toFixed(0) + 'KB', 8)} ${path.relative(HERE, d.p).replace(/\\/g, '/')}`);
  if (dirs[0]) console.log(`\n最新：${path.join(dirs[0].p)}`);
  process.exit(0);
}

console.error(`未知子命令：${cmd}\n运行 bash tools/ft tools/qa.mjs help 查看可用命令`);
process.exit(2);
