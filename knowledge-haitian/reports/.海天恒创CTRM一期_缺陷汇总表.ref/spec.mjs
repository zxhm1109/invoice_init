import fs from 'node:fs';

const MAT = 'F:/workbuddy_workfile/spaces/2026_11_18_14-32-23/ai-test-framework/.sheet-materials/20261231_0946/defects.json';
const data = JSON.parse(fs.readFileSync(MAT, 'utf8'));
const LAST = data.length + 1; // 表头第1行，数据第2..257行

const header = ['序号', '编号', '级别 / 分类', '所属模块', '归属端', '缺陷标题与实测现象', '关联用例 / 证据', '来源'];
const body = data.map(r => [r.no, r.id, r.level, r.module, r.owner, r.desc, r.ref, r.src]);

const sitLevels = ['P0 阻断', 'P1 严重', 'P2 一般', 'P3 建议'];
const uiLevels = ['UI·真实产品缺陷', 'UI·页面元素/路由问题', 'UI·其他断言不符'];
const modules = [...new Set(data.map(r => r.module))].sort((a, b) => a.localeCompare(b, 'zh-CN'));

const sRows = [
  ['维度', '分类', '条数', '占比'],
  ...sitLevels.map((lv, i) => {
    const r = 2 + i;
    return ['SIT 实锤级别', lv,
      { f: `=COUNTIF(缺陷汇总!$C$2:$C$${LAST},B${r})` },
      { f: `=IF(OR($C$6="",$C$6=0),"",C${r}/$C$6)` }];
  }),
  ['SIT 级别小计', '', { f: '=SUM(C2:C5)' }, { f: '=IF(OR($C$6="",$C$6=0),"",SUM(D2:D5))' }],
  ...uiLevels.map((lv, i) => {
    const r = 7 + i;
    return ['UI 执行问题分类', lv,
      { f: `=COUNTIF(缺陷汇总!$C$2:$C$${LAST},B${r})` },
      { f: `=IF(OR($C$10="",$C$10=0),"",C${r}/$C$10)` }];
  }),
  ['UI 分类小计', '', { f: '=SUM(C7:C9)' }, { f: '=IF(OR($C$10="",$C$10=0),"",SUM(D7:D9))' }],
  ['全部合计', '', { f: '=C6+C10' }, { f: '=IF(OR(C11="",C11=0),"",C11/C11)' }],
  [],
  ['模块分布', '所属模块', '条数', '占全部比例'],
  ...modules.map((m, i) => {
    const r = 14 + i;
    return ['模块', m,
      { f: `=COUNTIF(缺陷汇总!$D$2:$D$${LAST},B${r})` },
      { f: `=IF(OR($C$11="",$C$11=0),"",C${r}/$C$11)` }];
  }),
  [],
  ['口径：SIT 实锤 BUG-001~099 共 99 条（P0 红线按总报告 §三；BUG-020~023 据回归用例追溯补录）；UI 报告问题以 UI- 前缀单列，共 157 条；准出结论 ❌ 严禁提测 UAT / 上线。'],
];

export default {
  sheets: [
    {
      name: '缺陷汇总',
      rows: [header, ...body],
      styles: {
        th: { bold: true, fill: '#4472C4', color: '#FFFFFF', align: 'center', valign: 'center', border: 'thin' },
        td: { align: 'left', valign: 'top', border: 'thin' },
        ctr: { align: 'center', valign: 'top', border: 'thin' },
        wrap: { align: 'left', valign: 'top', wrap: true, border: 'thin' },
      },
      styleRanges: [
        { range: `A1:H1`, style: 'th' },
        { range: `A2:A${LAST}`, style: 'ctr' },
        { range: `B2:E${LAST}`, style: 'td' },
        { range: `F2:G${LAST}`, style: 'wrap' },
        { range: `H2:H${LAST}`, style: 'td' },
      ],
      columns: { A: 7, B: 22, C: 22, D: 20, E: 12, F: 68, G: 26, H: 22 },
      freeze: { rows: 1, cols: 2 },
      filter: `A1:H${LAST}`,
      conditionalFormats: [
        { range: `C2:C${LAST}`, op: '==', value: 'P0 阻断', style: { fill: '#FFC7CE', color: '#9C0006', bold: true } },
        { range: `C2:C${LAST}`, op: '==', value: 'P1 严重', style: { fill: '#FFEB9C', color: '#9C6500' } },
        { range: `C2:C${LAST}`, op: '==', value: 'UI·真实产品缺陷', style: { fill: '#FCE4D6', color: '#C55A11' } },
      ],
    },
    {
      name: '统计概览',
      rows: sRows,
      styles: {
        th: { bold: true, fill: '#4472C4', color: '#FFFFFF', align: 'center', valign: 'center', border: 'thin' },
        td: { align: 'left', valign: 'center', border: 'thin' },
        num: { align: 'right', valign: 'center', format: '#,##0', border: 'thin' },
        pct: { align: 'right', valign: 'center', format: '0.0%', border: 'thin' },
        sub: { bold: true, fill: '#D9E2F3', color: '#1F3864', border: 'thin' },
        subNum: { bold: true, fill: '#D9E2F3', color: '#1F3864', align: 'right', format: '#,##0', border: 'thin' },
        subPct: { bold: true, fill: '#D9E2F3', color: '#1F3864', align: 'right', format: '0.0%', border: 'thin' },
        note: { align: 'left', valign: 'center', wrap: true, color: '#595959' },
      },
      styleRanges: [
        { range: 'A1:D1', style: 'th' },
        { range: 'A13:D13', style: 'th' },
        { range: 'A2:B11', style: 'td' },
        { range: 'C2:C11', style: 'num' },
        { range: 'D2:D11', style: 'pct' },
        { range: 'A6:D6', style: 'sub' }, { range: 'C6', style: 'subNum' }, { range: 'D6', style: 'subPct' },
        { range: 'A10:D10', style: 'sub' }, { range: 'C10', style: 'subNum' }, { range: 'D10', style: 'subPct' },
        { range: 'A11:D11', style: 'sub' }, { range: 'C11', style: 'subNum' }, { range: 'D11', style: 'subPct' },
        { range: `A14:B${13 + modules.length}`, style: 'td' },
        { range: `C14:C${13 + modules.length}`, style: 'num' },
        { range: `D14:D${13 + modules.length}`, style: 'pct' },
      ],
      columns: { A: 20, B: 26, C: 12, D: 14 },
      freeze: { rows: 1, cols: 0 },
    },
  ],
};
