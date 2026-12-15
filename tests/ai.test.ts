import { test } from 'node:test'
import assert from 'node:assert/strict'
import { endpointFor, findings } from '../src/ai.ts'

test('支持基础地址和完整路径，不重复追加接口名', () => {
  const url = 'https://example.org/v1/chat/completions'
  assert.equal(endpointFor(' https://example.org/v1/ '), url)
  assert.equal(endpointFor(url), url)
  assert.equal(endpointFor(' '), '')
})

test('引用必须匹配指定行原文，越界和伪造引用待核对', () => {
  const data = [2, 1, 3, 0, '2'].map(line => ({ label: '关键词', text: '主题', line, quote: '实验' }))
  assert.deepEqual(findings(JSON.stringify(data), '课程\n实验主题').map(i => i.source), [2,null,null,null,null])
})

test('非结构化答复仅作为未核对的纯文本展示', () => {
  for (const raw of ['<b>回答</b>', '[null]', '[]', '{}']) {
    assert.deepEqual(findings(raw,'正文'), [{ label:'模型原文', text: raw, source: null }])
  }
})
