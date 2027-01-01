import fs from 'fs';
import { execFileSync } from 'child_process';
import { openUi } from '../regression/ui_layer.mjs';

const OUT = 'F:/workbuddy_workfile/spaces/2026_11_18_14-32-23/qa/caselib/reports/_ui_tmp';
fs.mkdirSync(OUT + '/ui', { recursive: true });
const u = await openUi();
try {
  const home = await u.gotoHome();
  console.log('home:', String(home).slice(0, 40));
  const reqs = [];
  u.page.on('request', rq => { if (rq.url().includes('/contractDelivery/detail/')) reqs.push({ url: rq.url(), method: rq.method(), post: (rq.postData() || '').slice(0, 400) }); });
  await u.nav('提货', 'delivery/purchase/deliveryOrder');
  const t = await u.waitText(/提货订单/, 20000);
  console.log('page open:', !!t);
  await u.sleep(2500);
  const headers = await u.page.evaluate(() => [...document.querySelectorAll('.el-table__header th, .el-table__fixed-right .el-table__header th')].map(x => (x.innerText || '').trim()).filter(Boolean));
  console.log('headers:', JSON.stringify(headers));
  console.log('reqs after load:', JSON.stringify(reqs.slice(0, 3)));
  await u.filter('deliveryNo', '4547');
  await u.sleep(2000);
  const body = await u.text();
  console.log('has 4547:', body.includes('4547'), 'has settleTime:', body.includes('2026-09-10 16:40:32'));
  console.log('body around:', body.slice(body.indexOf('4547'), body.indexOf('4547') + 400).replace(/\n/g, ' | '));
  await u.shot('UI-DL-002-detail.png', OUT);
  console.log('reqs after filter:', JSON.stringify(reqs.slice(-2)));
  // try download
  try {
    const [dl] = await Promise.all([
      u.page.waitForEvent('download', { timeout: 15000 }),
      u.page.locator('button:has-text("导出")').first().click(),
    ]);
    const p = `${OUT}/export.xlsx`;
    await dl.saveAs(p);
    console.log('download saved:', p, fs.statSync(p).size);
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
    fs.writeFileSync(`${OUT}/p.py`, py);
    const out = execFileSync('py', ['-3', `${OUT}/p.py`, p], { encoding: 'utf8' });
    const x = JSON.parse(out.trim().split('\n').pop());
    console.log('export hdr:', JSON.stringify(x.hdr));
    console.log('export row:', JSON.stringify(x.rows[0]));
  } catch (e) { console.log('download error:', String(e.message || e).slice(0, 300)); }
} finally {
  await u.close();
}
