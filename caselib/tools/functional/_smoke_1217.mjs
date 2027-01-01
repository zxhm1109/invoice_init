import fs from 'fs';
import { execFileSync } from 'child_process';
import { API, token } from '../lib/config.mjs';
const H = { token: token(), 'Content-Type': 'application/json;charset=utf-8' };
const post = async (p, b) => {
  const r = await fetch(API() + p, { method: 'POST', headers: H, body: JSON.stringify(b) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 300) }; }
  return { http: r.status, json: j };
};
const parseXlsx = async (buf, name) => {
  const file = `F:/workbuddy_workfile/spaces/2026_11_18_14-32-23/qa/caselib/reports/_tmp_${name}.xlsx`;
  fs.writeFileSync(file, buf);
  const py = `import openpyxl,json,sys
ws=openpyxl.load_workbook(sys.argv[1]).active
rows=list(ws.values)
def n(v):
    if v is None: return ''
    if hasattr(v,'strftime'):
        if hasattr(v,'hour') and (v.hour or v.minute or v.second):
            return '%d/%d/%d %02d:%02d:%02d'%(v.year,v.month,v.day,v.hour,v.minute,v.second)
        return '%d/%d/%d'%(v.year,v.month,v.day)
    return str(v)
print(json.dumps({'hdr':[str(x) for x in (rows[0] if rows else [])],'rows':[[n(c) for c in row] for row in rows[1:]]},ensure_ascii=False))`;
  fs.writeFileSync(file + '.py', py);
  const out = execFileSync('py', ['-3', file + '.py', file], { encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop());
};
const exportX = async (condition, name, extra = {}) => {
  const r = await fetch(API() + '/huanghe/contractDelivery/detail/export', {
    method: 'POST', headers: H, body: JSON.stringify({ pageNo: 1, pageSize: 500, condition, ...extra }),
  });
  const buf = Buffer.from(await r.arrayBuffer());
  const x = await parseXlsx(buf, name);
  return { http: r.status, bytes: buf.length, ...x };
};

for (const [no, condExtra] of [['4810', {}], ['4550', {}], ['LDS34DP2260921003', {}]]) {
  const cond = { deliveryNo: no, ...condExtra };
  const qr = await post('/huanghe/contractDelivery/detail/query', { condition: cond, pageNo: 1, pageSize: 200 });
  const data = qr.json.data || [];
  console.log(`\n===== deliveryNo=${no} query http=${qr.http} code=${qr.json.code} rows=${data.length} keys=${Object.keys(qr.json)} =====`);
  if (data[0]) console.log('row0:', JSON.stringify({ id: data[0].id, goodsName: data[0].goodsName, applyNum: data[0].applyNum, settleNum: data[0].settleNum, settleTime: data[0].settleTime, invoiceStatus: data[0].invoiceStatus, invoicedNum: data[0].invoicedNum, invoiceEntities: data[0].invoiceEntities }));
  const ex = await exportX(cond, no);
  console.log(`export http=${ex.http} bytes=${ex.bytes} rows=${ex.rows.length} hdr=${ex.hdr.length}`);
  console.log('hdr idx:', JSON.stringify(Object.fromEntries(['提货单单号', '商品', '提货数量', '结算日期', '结算数量', '开票数量', '开票状态', '匹配数量', '发票号码', '发票日期', '开单日期'].map(k => [k, ex.hdr.indexOf(k)]))));
  for (const r of ex.rows.slice(0, 12)) console.log('  row:', JSON.stringify({ no: r[ex.hdr.indexOf('提货单单号')], goods: r[ex.hdr.indexOf('商品')], num: r[ex.hdr.indexOf('提货数量')], settle: r[ex.hdr.indexOf('结算日期')], match: r[ex.hdr.indexOf('匹配数量')], invNo: r[ex.hdr.indexOf('发票号码')], invDate: r[ex.hdr.indexOf('发票日期')] }));
}

// date range tests
for (const [label, cond] of [
  ['begin+end', { invoiceDateBegin: '2026-12-05', invoiceDateEnd: '2026-12-10' }],
  ['begin-only', { invoiceDateBegin: '2026-12-10' }],
  ['end-only', { invoiceDateEnd: '2026-12-05' }],
]) {
  const qr = await post('/huanghe/contractDelivery/detail/query', { condition: cond, pageNo: 1, pageSize: 500 });
  const ex = await exportX(cond, 'date_' + label);
  const qids = (qr.json.data || []).map(x => x.id).sort((a, b) => a - b);
  const iNo = ex.hdr.indexOf('提货单单号'), iInv = ex.hdr.indexOf('发票号码');
  console.log(`\nDATE ${label} ${JSON.stringify(cond)} queryRows=${qids.length} exportRows=${ex.rows.length} qids=${JSON.stringify(qids.slice(0, 20))}`);
  console.log('  exportNo+Inv:', JSON.stringify(ex.rows.slice(0, 10).map(r => ({ no: r[iNo], inv: r[iInv] }))));
}

// filter tests
for (const cond of [
  {},
  { salesType: 1 }, { salesType: 2 },
  { contractId: 237936 },
  { goodsId: 282 },
  { payStatus: 1 }, { payStatus: 2 },
  { categoryName: '豆粕' },
  { contractDeliveryId: 5193 },
  { contractDeliveryIds: [5193, 5194] },
]) {
  const qr = await post('/huanghe/contractDelivery/detail/query', { condition: cond, pageNo: 1, pageSize: 1000 });
  const data = qr.json.data || [];
  const ex = await exportX(cond, 'filter');
  console.log(`\nFILTER ${JSON.stringify(cond)} query=${data.length} export=${ex.rows.length} total=${qr.json.total} qFirst=${data[0] && data[0].id}`);
}
