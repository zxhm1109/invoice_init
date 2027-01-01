// 将复测（retest）轮次的用例结果合并回全量 manifest（以最新复测为准），并同步 evidence/ui 文件
// 用法：node tools/merge_rerun_manifest.mjs --base=<全量目录> --rerun=<复测目录1> [--rerun=<复测目录2> ...]
// 目录均相对 caselib/reports/ui/。合并后 base 目录内的 manifest.json/evidence/ui 直接更新。
import fs from 'node:fs';
import path from 'node:path';

const UIROOT = 'F:/workbuddy_workfile/spaces/2026_11_18_14-32-23/qa/caselib/reports/ui';
const argv = process.argv.slice(2);
const arg = (k) => { const e = argv.find(a => a.startsWith(k + '=')); return e ? e.slice(k.length + 1) : ''; };
const baseName = arg('--base');
if (!baseName) throw new Error('需要 --base=<全量目录名>');
const reruns = argv.filter(a => a.startsWith('--rerun=')).map(a => a.slice(8));

const baseDir = path.join(UIROOT, baseName);
const manifest = JSON.parse(fs.readFileSync(path.join(baseDir, 'manifest.json'), 'utf8'));
const byIdx = new Map(manifest.cases.map((c, i) => [c.case_id, i]));
let replaced = 0;
for (const r of reruns) {
  const rDir = path.join(UIROOT, r);
  const rm = JSON.parse(fs.readFileSync(path.join(rDir, 'manifest.json'), 'utf8'));
  for (const c of rm.cases) {
    const idx = byIdx.get(c.case_id);
    if (idx === undefined) continue;
    const old = manifest.cases[idx];
    if (old.verdict === c.verdict && JSON.stringify(old.assertions) === JSON.stringify(c.assertions)) continue;
    manifest.cases[idx] = { ...c, rerun_from: r };
    replaced++;
    // 同步 evidence / ui 文件
    for (const [srcDir, dstDir] of [['evidence', 'evidence'], ['ui', 'ui']]) {
      const src = path.join(rDir, srcDir, `${c.case_id}.json`);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(baseDir, dstDir, `${c.case_id}.json`));
    }
    for (const ext of ['.png', '.dom.txt', '.network.json']) {
      const src = path.join(rDir, 'ui', `${c.case_id}${ext}`);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(baseDir, 'ui', `${c.case_id}${ext}`));
    }
  }
}
// 重算 verdict 汇总
const v = {};
for (const c of manifest.cases) v[c.verdict] = (v[c.verdict] || 0) + 1;
manifest.verdict = v;
manifest.pass = v.PASS || 0;
manifest.fail = v.FAIL || 0;
manifest.blocked = v.BLOCKED || 0;
fs.writeFileSync(path.join(baseDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`合并 ${replaced} 条复测结果 → ${baseName}`);
console.log('verdicts:', JSON.stringify(v), '/', manifest.cases.length);
