import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkProjectGuard, scanForeignIds } from './project_guard.mjs';
import { versionRootDirs, walkVersionReports } from './report_roots.mjs';
import { loadProjects } from './config.mjs';

const PROJECTS = loadProjects().projects;

const makeProfile = (over = {}) => ({
  project: 'ctrm',
  repos: {
    backend: { path: '/repo/backend' },
    frontend: { path: '/repo/frontend' },
  },
  db: { enabled: true, database: 'jianong-ctrm' },
  systems: { CTRM: { api: `http://${PROJECTS.ctrm.apiHost}/ctrm-base-01-api` } },
  ...over,
});

const gitOK = (p) => String(p).includes('frontend')
  ? { branch: PROJECTS.ctrm.frontend.branch, sha: 'bbbbbbbb' }
  : { branch: PROJECTS.ctrm.backend.branch, sha: 'aaaaaaaa' };
const gitHaitian = (p) => String(p).includes('frontend')
  ? { branch: PROJECTS.haitian.frontend.branch, sha: 'dddddddd' }
  : { branch: PROJECTS.haitian.backend.branch, sha: 'cccccccc' };

test('项目指纹一致时通过', () => {
  const r = checkProjectGuard({
    profile: makeProfile(), profileName: 'ctrm-full', projects: PROJECTS,
    kbRoot: '/kb/ctrm', gitInfoFn: gitOK,
    fsImpl: { existsSync: () => true, readdirSync: () => [], readFileSync: () => '' },
  });
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.equal(r.summary.apiHost, PROJECTS.ctrm.apiHost);
});

test('分支 / DB / API host 不符均 fail-closed', () => {
  const base = {
    profileName: 'haitian-full', projects: PROJECTS, kbRoot: '/kb/haitian',
    fsImpl: { existsSync: () => true, readdirSync: () => [], readFileSync: () => '' },
  };
  const r = checkProjectGuard({
    ...base, profile: makeProfile({ project: 'haitian', db: { enabled: true, database: 'jianong-ctrm' }, systems: { CTRM: { api: `http://${PROJECTS.ctrm.apiHost}/api` } } }),
    gitInfoFn: gitOK,
  });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /backend 分支不符/);
  assert.match(r.errors.join('\n'), /frontend 分支不符/);
  assert.match(r.errors.join('\n'), /DB 不符/);
  assert.match(r.errors.join('\n'), /API host 不符/);
  const r2 = checkProjectGuard({ ...base, profile: makeProfile({ project: 'haitian', db: { enabled: true, database: PROJECTS.haitian.db }, systems: { CTRM: { api: `http://${PROJECTS.haitian.apiHost}/trial-ctrm/api` } } }), gitInfoFn: gitHaitian });
  assert.equal(r2.ok, true, r2.errors.join('; '));
});

test('知识库混入其他项目 ID 前缀即拦截', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-'));
  try {
    fs.mkdirSync(path.join(tmp, 'cases/api/HT'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'cases/api/CT'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'cases/api/HT/API-HT-001.yaml'), 'id: API-HT-001\n');
    const foreign = Object.entries(PROJECTS).filter(([k]) => k !== 'ctrm').flatMap(([, v]) => v.idPrefixes);
    const hits = scanForeignIds(tmp, foreign);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].id, 'API-HT-001');
    // 合法本库前缀不误报
    fs.writeFileSync(path.join(tmp, 'cases/api/CT/API-CT-001.yaml'), 'id: API-CT-001\n');
    assert.equal(scanForeignIds(tmp, foreign).length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('版本报告根目录按项目隔离且旧归档兼容', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-'));
  try {
    const mk = (rel, content) => {
      const p = path.join(tmp, rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, content);
    };
    mk('reports/version/2026-12-01/aaa_bbb/100000/version-summary.json', '{}');
    mk('reports/version/ctrm/2026-12-23/ccc_ddd/110000/version-summary.json', '{}');
    mk('reports/version/haitian/2026-12-23/eee_fff/120000/version-summary.json', '{}');
    const ctrmFiles = walkVersionReports(tmp, 'ctrm', n => n === 'version-summary.json');
    assert.equal(ctrmFiles.length, 2, 'ctrm 看到旧归档 + 自身归档');
    assert.ok(ctrmFiles.every(f => !f.replace(/\\/g, '/').includes('/haitian/')));
    const haitianFiles = walkVersionReports(tmp, 'haitian', n => n === 'version-summary.json');
    assert.equal(haitianFiles.length, 1);
    assert.ok(haitianFiles[0].replace(/\\/g, '/').includes('/haitian/'));
    assert.equal(versionRootDirs(tmp, 'haitian').length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
