// ============================================================================
// 测试资产保存 · UT / ST 每层独立落盘
// 产物：<OUT>/<layer>/asset-manifest.json
//       <OUT>/<layer>/assets/<脚本快照>          （脚本源码 + SHA256）
//       证据文件清单（路径 / 字节数 / SHA256）+ 用例清单 + 报告入口
// 设计：UT 与 ST 都必须做资产保存；不依赖第三方服务，离线可核验。
// ============================================================================
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const walk = (dir, base, acc = []) => {
  if (!fs.existsSync(dir)) return acc;
  for (const name of fs.readdirSync(dir)) {
    const full = `${dir}/${name}`;
    const rel = path.relative(base, full).replace(/\\/g, '/');
    // rel 带层目录前缀（如 st/assets/xxx、ut/asset-manifest.json），按尾段排除
    if (rel === 'asset-manifest.json' || rel.endsWith('/asset-manifest.json')) continue;
    if (rel.startsWith('assets/') || rel.includes('/assets/')) continue;
    if (fs.statSync(full).isDirectory()) walk(full, base, acc);
    else acc.push({ path: rel, bytes: fs.statSync(full).size, sha256: sha256(full) });
  }
  return acc;
};

/**
 * 保存单层测试资产
 * @param {object} o
 * @param {string} o.OUT         版本测试归档根
 * @param {string} o.layer       'ut' | 'st'
 * @param {string} o.scriptRel   相对 caselib 的测试脚本路径
 * @param {string} o.HERE        caselib 根
 * @param {Array}  o.cases       用例清单（UT=TAP 用例 / ST=manifest.cases）
 * @param {string} o.reportRel   相对归档根的报告路径
 * @param {string} o.run_id      版本测试 run_id
 */
export function saveLayerAssets({ OUT, HERE, layer, scriptRel, cases = [], reportRel = '', run_id = '' }) {
  const layerDir = `${OUT}/${layer}`;
  const assetsDir = `${layerDir}/assets`;
  fs.mkdirSync(assetsDir, { recursive: true });

  // 1) 脚本快照（源码资产）
  const scriptAbs = scriptRel.startsWith('/') ? scriptRel : `${HERE}/${scriptRel}`;
  const snapName = path.basename(scriptRel);
  const snapAbs = `${assetsDir}/${snapName}`;
  if (fs.existsSync(scriptAbs)) fs.copyFileSync(scriptAbs, snapAbs);
  const script = {
    path: scriptRel,
    snapshot: `${layer}/assets/${snapName}`,
    sha256: fs.existsSync(snapAbs) ? sha256(snapAbs) : '',
    bytes: fs.existsSync(snapAbs) ? fs.statSync(snapAbs).size : 0,
  };

  // 2) 用例资产（UT=测试点 / ST=API/UI/静态用例）
  const caseAssets = cases.map((c, i) => ({
    id: c.case_id || c.id || c.name || `${layer.toUpperCase()}-${String(i + 1).padStart(2, '0')}`,
    name: c.name || c.title || c.case_id || c.id || '',
    layer: c.layer || c.meta?.layer || c.case_meta?.layer || '',
    verdict: c.verdict || (c.pass === true ? 'PASS' : (c.pass === false ? 'FAIL' : '')),
    assertion_count: Array.isArray(c.assertions) ? c.assertions.length : 0,
  }));

  // 3) 证据文件清单（含报告、日志、payload、截图；逐文件 SHA256）
  const evidence = walk(layerDir, OUT);

  const manifest = {
    layer,
    run_id,
    saved_at: new Date().toISOString(),
    script,
    case_count: caseAssets.length,
    cases: caseAssets,
    evidence_count: evidence.length,
    evidence,
    report: reportRel,
    note: layer === 'ut'
      ? 'UT 资产：node:test 方法级用例脚本快照 + TAP + summary；断言为单改动方法输入输出契约。'
      : 'ST 资产：提交功能测试脚本快照 + manifest + 逐断言证据 + UI 截图；用例含 API/UI/静态层标记。',
  };
  const manifestRel = `${layer}/asset-manifest.json`;
  fs.writeFileSync(`${layerDir}/asset-manifest.json`, JSON.stringify(manifest, null, 2));
  return {
    manifest: manifestRel,
    script: script.path,
    script_sha256: script.sha256,
    snapshot: script.snapshot,
    case_count: caseAssets.length,
    evidence_count: evidence.length,
    report: reportRel,
  };
}
