// V1.3 阶段 E：NF 用例校准（兼容性精度、无障碍降级、性能分层与并发、可靠性 api/ops 分层）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(KB, 'cases/formal');
let changed = 0, applied = 0;
const skipped = [];

function patch(id, pairs) {
  const p = path.join(DIR, `${id}.yaml`);
  let t = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const orig = t;
  for (const [from, to] of pairs) {
    if (!t.includes(from)) {
      if (t.includes(to)) continue;
      skipped.push(`${id}: ${from.slice(0, 80)}`);
      continue;
    }
    t = t.split(from).join(to);
    applied += 1;
  }
  if (t !== orig) { fs.writeFileSync(p, t, 'utf8'); changed += 1; }
}

// 1) TC-CP-09 数量精度 4 位（金额 2 / 数量 4 / 单价 4）
patch('TC-CP-09', [
  ['兼容性矩阵 Chrome × 金额2位/数量6位/千分位', '兼容性矩阵 Chrome × 金额2位/数量4位/单价4位/千分位'],
  ['金额2位/数量6位/千分位', '金额2位/数量4位/单价4位/千分位'],
]);

// 2) TC-A11Y-01~06 降级为 P3/C 参考级，移出核心准出基线
for (let i = 1; i <= 6; i++) {
  const id = `TC-A11Y-0${i}`;
  patch(id, [
    ['priority: P1', 'priority: P3'],
    ['criticality: B', 'criticality: C'],
    ['core: true', 'core: false'],
    ['exec_note: 仅设计基线，未实测；须经负责人确认 SLO/标准并在 execute 档显式授权后执行，不得据本用例存在判为通过。',
     'exec_note: 参考级非功能用例，已移出一期核心准出基线（约 80 人内部桌面业务系统，WCAG 2.1 AA / axe-core / NVDA 读屏不作一期验收门槛）；仅设计基线，未实测。'],
    ['- 未实测', '- 未实测\n- 参考级（移出核心准出基线）'],
  ]);
}

// 3) TC-PERF-01~06 改标 api 层、并发梯度 10/30/50/80 VU、明确 SLO 前置条件
for (let i = 1; i <= 6; i++) {
  const id = `TC-PERF-0${i}`;
  patch(id, [
    ['layer: ui', 'layer: api'],
    ['10/50/100/200 VU', '10/30/50/80 VU'],
    ['exec_note: 仅设计基线，未实测；须经负责人确认 SLO/标准并在 execute 档显式授权后执行，不得据本用例存在判为通过。',
     'exec_note: api 层接口压测（perf/locustfile.py），并发梯度按恒创全员约 80 人校准为 10/30/50/80 VU；候选 SLO（CPU≤70%/内存≤80%/DB连接≤80%/错误率≤1%）须负责人书面确认后方可判达标，未授权 execute 前不得判达标。'],
    ['- 未实测', '- 未实测\n- api层压测\n- SLO待确认'],
  ]);
}

// 4) TC-REL-01~06 调整为 api/ops 分层，拆出日常 P0 UI 集
const DAILY_UI = '日常 UI P0 故障降级回归由 TC-SY-006A/006B/018 承接；本用例属 api/ops 层。';
for (let i = 1; i <= 6; i++) {
  const id = `TC-REL-0${i}`;
  const opsSpecial = (i === 4 || i === 6);
  const pairs = [
    ['layer: ui', 'layer: api'],
    ['priority: P0', 'priority: P1'],
    ['criticality: C', 'criticality: B'],
    ['core: true', 'core: false'],
    ['exec_note: 仅设计基线，未实测；须经负责人确认 SLO/标准并在 execute 档显式授权后执行，不得据本用例存在判为通过。',
     `exec_note: ${DAILY_UI}${opsSpecial ? ' 归入上线前运维/灾备专项演练，不混入日常 UI P0 回归。' : ' 接口层故障注入/恢复演练。'} 未实测，须负责人确认 SLO 后执行。`],
    ['- 未实测', '- 未实测\n- api/ops'],
  ];
  if (opsSpecial) pairs.push(['type: 功能', 'type: 可用性']);
  patch(id, pairs);
}

console.log(JSON.stringify({ changed, applied, skipped }, null, 2));
