// ============================================================================
// 项目指纹自检（防相近项目串台，fail-closed）
// 校验：项目ID / 档位归属 / 知识库根 / 前后端分支与 HEAD / DB 名 / API host / 用例ID前缀
// 任一不符即停机（退出码 3），不允许凭印象跨项目套用用例或脚本。
// 用法：
//   import { assertProjectGuard, checkProjectGuard } from '../lib/project_guard.mjs';
//   assertProjectGuard();   // 执行入口前置，失败直接 exit(3)
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig, loadProjects, knowledgeRoot, project as currentProject } from './config.mjs';

const hostOf = (url) => {
  const s = String(url || '').trim();
  if (!s) return '';
  try { return new URL(s.includes('://') ? s : 'http://' + s).host.toLowerCase(); }
  catch { return s.toLowerCase().replace(/\/.*$/, ''); }
};

const gitInfo = (repo) => {
  try {
    const g = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();
    return { sha: g('rev-parse', '--short=8', 'HEAD'), branch: g('branch', '--show-current') };
  } catch { return { sha: 'unknown', branch: 'unknown' }; }
};

/** 扫描知识库 requirements/ 与 cases/ 下 yaml 的 id 字段，找出属于其他项目的 ID */
export function scanForeignIds(root, forbiddenPrefixes, fsImpl = fs, pathImpl = path) {
  const hits = [];
  const prefixes = (forbiddenPrefixes || []).filter(Boolean);
  if (!prefixes.length || !root || !fsImpl.existsSync(root)) return hits;
  const walk = (dir) => {
    for (const ent of fsImpl.readdirSync(dir, { withFileTypes: true })) {
      const p = pathImpl.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (/\.ya?ml$/i.test(ent.name)) {
        const txt = fsImpl.readFileSync(p, 'utf8');
        for (const m of txt.matchAll(/^id:\s*["']?([A-Za-z0-9_-]+)["']?/gm)) {
          const id = m[1];
          const hit = prefixes.find(pre => id.startsWith(pre));
          if (hit) hits.push({ file: p, id, prefix: hit });
        }
      }
    }
  };
  for (const sub of ['requirements', 'cases']) {
    const dir = pathImpl.join(root, sub);
    if (fsImpl.existsSync(dir)) walk(dir);
  }
  return hits;
}

/** 纯检查：返回 { ok, errors, warns, project, summary }，不抛异常 */
export function checkProjectGuard({
  profile,
  profileName,
  projects,
  kbRoot,
  gitInfoFn = gitInfo,
  fsImpl = fs,
  pathImpl = path,
} = {}) {
  const errors = [];
  const warns = [];
  const reg = projects || loadProjects().projects || {};
  const p = profile || loadConfig().profile;
  const name = profileName || loadConfig().profileName;
  const pid = p.project || '';
  const info = reg[pid];
  const root = kbRoot ?? (info ? knowledgeRoot() : '');
  const summary = { project: pid, profile: name, knowledgeRoot: root, backend: {}, frontend: {}, db: '', apiHost: '' };

  if (!pid) errors.push(`档位 "${name}" 缺 project 字段，无法确认项目归属`);
  else if (!info) errors.push(`项目 "${pid}" 未在 config/projects.json 登记`);
  else {
    if (!(info.profiles || []).includes(name)) errors.push(`档位 "${name}" 未列入项目 "${pid}" 的 profiles`);
    if (!root || !fsImpl.existsSync(root)) errors.push(`项目 "${pid}" 知识库根不存在：${root}`);
    // 前后端分支与 HEAD
    for (const key of ['backend', 'frontend']) {
      const r = p.repos?.[key];
      const want = info[key]?.branch;
      if (!r || !want) { warns.push(`未配置 ${key} 仓库或注册表缺期望分支`); continue; }
      const g = gitInfoFn(r.path);
      summary[key] = { path: r.path, branch: g.branch, sha: g.sha, expectedBranch: want };
      if (g.branch !== want) {
        errors.push(`${key} 分支不符：当前 ${g.branch}@${g.sha}，项目 "${pid}" 要求 ${want}（本地源码目录可能未切到本项目分支）`);
      } else if (!g.sha || g.sha === 'unknown') {
        errors.push(`${key} 无法读取 HEAD sha：${r.path}`);
      }
    }
    // DB 名
    if (p.db?.enabled !== false && p.db?.database) {
      summary.db = p.db.database;
      if (info.db && p.db.database !== info.db) errors.push(`DB 不符：配置 ${p.db.database}，项目 "${pid}" 要求 ${info.db}`);
    }
    // API host
    const api = p.systems?.CTRM?.api || '';
    if (api) {
      summary.apiHost = hostOf(api);
      if (info.apiHost && summary.apiHost && summary.apiHost !== hostOf(info.apiHost)) {
        errors.push(`API host 不符：配置 ${summary.apiHost}，项目 "${pid}" 要求 ${hostOf(info.apiHost)}`);
      }
    }
    // ID 前缀串台：凡出现其他项目专有前缀即停机；本项目已登记的共有前缀不算串台
    const ownPrefixes = (info.idPrefixes || []).filter(Boolean);
    const foreign = Object.entries(reg)
      .filter(([k]) => k !== pid)
      .flatMap(([, v]) => (v.idPrefixes || []).filter(pre => !ownPrefixes.some(o => o === pre || o.startsWith(pre))));
    const hits = scanForeignIds(root, foreign, fsImpl, pathImpl);
    if (hits.length) {
      const brief = hits.slice(0, 8).map(h => `${h.id} (${pathImpl.basename(h.file)})`).join('、');
      errors.push(`知识库混入其他项目 ID（${hits.length} 处）：${brief}${hits.length > 8 ? ' ...' : ''}`);
    }
  }
  return { ok: errors.length === 0, errors, warns, project: pid, summary };
}

/** 执行入口前置：不通过即打印项目指纹并 exit(3) */
export function assertProjectGuard() {
  const r = checkProjectGuard({ kbRoot: knowledgeRoot() });
  const s = r.summary;
  const line = `项目指纹 [${r.project || '未登记'}] 档位=${s.profile} 知识库=${s.knowledgeRoot} ` +
    `后端=${s.backend.branch || '-'}@${s.backend.sha || '-'} 前端=${s.frontend.branch || '-'}@${s.frontend.sha || '-'} ` +
    `DB=${s.db || '-'} API=${s.apiHost || '-'}`;
  if (r.ok) {
    console.log(line);
    for (const w of r.warns) console.log(`  [WARN] ${w}`);
    return r;
  }
  console.error(`\n✗ 项目指纹自检失败（fail-closed，禁止跨项目执行）`);
  console.error(`  ${line}`);
  for (const e of r.errors) console.error(`  [FAIL] ${e}`);
  console.error(`  处理：核对 --profile 与 --root 是否对应同一项目；源码分支需切到 config/projects.json 登记分支；禁止把其他项目用例/脚本放进本库。\n`);
  process.exit(3);
}
