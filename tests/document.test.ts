import test from 'node:test'
import assert from 'node:assert/strict'
import { imageExtension, regionRange } from '../src/document.ts'

test('duplicate and missing lines, adjusted draft', () => {
  const rows = ['中文', '', '中文'].map(text => ({ text, points: [], confidence: null }))
  assert.deepEqual(regionRange(rows, 2, '中文\n中文'), [3, 5])
  assert.equal(regionRange(rows, 1, '中文\n中文'), null)
  assert.equal(regionRange(rows, 2, '已修改'), null)
})

test('upload format and boundaries', () => {
  const f = { name: '示例.PNG', size: 60 * 1024 * 1024, type: 'image/png' }
  assert.equal(imageExtension(f), 'png')
  assert.equal(imageExtension({ ...f, name: 'clipboard' }), 'png')
  for (const size of [0, f.size + 1]) assert.throws(() => imageExtension({ ...f, size }))
  assert.throws(() => imageExtension({ ...f, name: 'img.svg' }))
})
