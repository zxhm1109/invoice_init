// 版本报告归档根目录：按当前项目隔离，兼容旧路径历史
//   新归档：reports/version/<project>/<date>/<sha>/<ts>/
//   旧归档：reports/version/<date>/<sha>/<ts>/（仅 ctrm 项目认领，且跳过其他项目子目录）
import fs from 'node:fs';
import path from 'node:path';
import { loadProjects } from './config.mjs';

export function versionRootDirs(HERE, pid, fsImpl = fs, pathImpl = path) {
  const base = pathImpl.join(HERE, 'reports/version');
  const projects = Object.keys(loadProjects().projects || {});
  const out = [];
  if (pid) {
    const own = pathImpl.join(base, pid);
    if (fsImpl.existsSync(own)) out.push({ dir: own, excludeDirs: [] });
    if (pid === 'ctrm' && fsImpl.existsSync(base)) {
      out.push({ dir: base, excludeDirs: projects.filter(k => k !== pid) });
    }
  } else if (fsImpl.existsSync(base)) {
    out.push({ dir: base, excludeDirs: [] });
  }
  return out;
}

/** 递归遍历项目可见的版本归档文件，自动跳过其他项目目录与重复目录 */
export function walkVersionReports(HERE, pid, matchName, fsImpl = fs, pathImpl = path) {
  const roots = versionRootDirs(HERE, pid, fsImpl, pathImpl);
  const files = [];
  const seen = new Set();
  const walk = (dir, excludes) => {
    for (const ent of fsImpl.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) {
        if (excludes.includes(ent.name)) continue;
        walk(pathImpl.join(dir, ent.name), []);
      } else if (matchName(ent.name)) {
        const p = pathImpl.join(dir, ent.name);
        if (!seen.has(p)) { seen.add(p); files.push(p); }
      }
    }
  };
  for (const r of roots) walk(r.dir, r.excludeDirs);
  return files;
}
