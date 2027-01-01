// ui_layer.mjs 纯函数单测（node --test，无需真实浏览器）
// 覆盖治「不到位/不稳定」的三个可测内核：收敛统计、收支归一、表头语义定位。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAmountType, summarizeRequests, headerColumnIndex } from './ui_layer.mjs';

test('normalizeAmountType: 原始码与字典 label 归一到同一 dir', () => {
  assert.equal(normalizeAmountType('4').dir, 'out');
  assert.equal(normalizeAmountType('划出').dir, 'out');
  assert.equal(normalizeAmountType('3').dir, 'in');
  assert.equal(normalizeAmountType('转入').dir, 'in');
  assert.equal(normalizeAmountType('划入').dir, 'in');
  assert.equal(normalizeAmountType('退款').dir, 'out');
  assert.equal(normalizeAmountType('未知XYZ').dir, 'unknown');
});

test('normalizeAmountType: 按 dir 断言不受裸数字渲染影响', () => {
  // 旧用例用 includes('划出') 判定，裸码 4 会误判；归一后一律按 dir
  const raw = '4';
  assert.equal(normalizeAmountType(raw).dir === 'out', true);
  assert.equal(String(raw).includes('划出'), false); // 反证旧写法为何失效
});

test('summarizeRequests: 超出阈值的重复接口被标记 repeat', () => {
  const reqs = [
    { method: 'GET', url: 'http://x/huanghe/contract/getByParentCode?id=1', status: 200 },
    { method: 'GET', url: 'http://x/huanghe/contract/getByParentCode?id=2', status: 200 },
    { method: 'GET', url: 'http://x/huanghe/contract/getByParentCode?id=3', status: 200 },
    { method: 'GET', url: 'http://x/huanghe/contract/getByParentCode?id=4', status: 200 },
    { method: 'GET', url: 'http://x/huanghe/contract/getByParentCode?id=5', status: 200 },
    { method: 'GET', url: 'http://x/huanghe/contract/getByParentCode?id=6', status: 200 },
    { method: 'GET', url: 'http://x/huanghe/contract/getByParentCode?id=7', status: 200 },
    { method: 'POST', url: 'http://x/huanghe/tradeTicket/save', postData: '{"applyType":3}', status: 200 },
  ];
  const r = summarizeRequests(reqs, 5);
  assert.equal(r.total, 8);
  const dup = r.byUrl.find(x => x.api.includes('getByParentCode'));
  assert.equal(dup.count, 7);
  assert.equal(dup.repeat, true);
  assert.equal(r.repeats.length, 1);
  const save = r.byUrl.find(x => x.api.includes('tradeTicket/save'));
  assert.equal(save.repeat, false);
  assert.match(save.params, /applyType/);
});

test('summarizeRequests: 阈值内不误报', () => {
  const reqs = Array.from({ length: 5 }, (_, i) => ({ method: 'GET', url: 'http://x/api/' + i, status: 200 }));
  const r = summarizeRequests(reqs, 5);
  assert.equal(r.byUrl.length, 5); // 去 query 后同 URL 分组为 1
  assert.equal(r.repeats.length, 0);
});

test('headerColumnIndex: 按表头文字定位列，不依赖列序号', () => {
  const headers = ['序号', '业务合同编号', '收支类型', '金额'];
  assert.equal(headerColumnIndex(headers, '收支类型'), 2);
  assert.equal(headerColumnIndex(headers, '金额'), 3);
  assert.equal(headerColumnIndex(headers, '不存在'), -1);
  assert.equal(headerColumnIndex(['序号', '合同编号(业务)'], '合同编号'), 1); // 包含匹配
});
