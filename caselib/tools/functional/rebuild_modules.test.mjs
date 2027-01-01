// 模块注册表生成器纯函数单测（不依赖浏览器/DB）
import test from 'node:test';
import assert from 'node:assert/strict';

// 复刻被测纯函数（与 rebuild_modules.mjs 保持一致）；如改生成器需同步此处
const STOP = new Set(['list', 'detail', 'edit', 'create', 'add', 'save', 'query', 'select', 'page', 'index', 'apply', 'view', 'manage', 'config']);
function tokens(s) {
  return String(s || '').replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().split(/[^a-z0-9]+/).filter(t => t && t.length >= 3 && !STOP.has(t));
}
function slugify(name) {
  return String(name).replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
function parseRequestMapping(src) {
  return (src.match(/@RequestMapping\(["']([^"']+)["']\)/) || [])[1] || '';
}
function parseTableName(src) {
  return [...src.matchAll(/@TableName\(["']([^"']+)["']\)/g)].map(m => m[1]);
}
function parseRouteBlock(src) {
  return [...src.matchAll(/path:\s*['"]([^'"]+)['"][\s\S]{0,400}?name:\s*['"]([^'"]+)['"]/g)]
    .map(m => ({ path: m[1], name: m[2] }));
}

test('tokens：驼峰拆分 + 停用词过滤（防匹配泛化）', () => {
  assert.deepEqual(tokens('getByParentCode').sort(), ['code', 'get', 'parent'].sort());
  assert.deepEqual(tokens('sale-list'), ['sale']);
  assert.deepEqual(tokens('contract/sale/apply/edit'), ['contract', 'sale']);
});

test('slugify：驼峰/符号归一（module_id 稳定）', () => {
  assert.equal(slugify('protocolDetail'), 'protocol-detail');
  assert.equal(slugify('sale-list'), 'sale-list');
  assert.equal(slugify('China/USA 2026'), 'china-usa-2026');
});

test('parseRequestMapping：抓资源前缀', () => {
  assert.equal(parseRequestMapping('@RequestMapping("/huanghe/contract")'), '/huanghe/contract');
  assert.equal(parseRequestMapping('@RestController\n@RequestMapping("/mcp")'), '/mcp');
  assert.equal(parseRequestMapping('class Foo {}'), '');
});

test('parseTableName：抓全部表名', () => {
  assert.deepEqual(parseTableName('@TableName("dbt_contract")\nclass A{}\n@TableName("dbp_contract_account")\nclass B{}'), ['dbt_contract', 'dbp_contract_account']);
});

test('parseRouteBlock：从路由源码抽 path+name', () => {
  const src = `path: 'sale', name: 'sale-list', meta: { title: '销售合同' },\npath: 'apply', name: 'apply-edit',`;
  assert.deepEqual(parseRouteBlock(src), [
    { path: 'sale', name: 'sale-list' },
    { path: 'apply', name: 'apply-edit' },
  ]);
});
