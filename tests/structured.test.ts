import { test } from 'node:test'
import assert from 'node:assert/strict'
import { strFromU8, unzipSync } from 'fflate'
import { extractStructure } from '../src/structured.ts'
import { officeDocument } from '../src/office.ts'

function box(text: string, x: number, y: number, w = 60, h = 20) {
  return {
    text,
    confidence: 0.95,
    points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]
  }
}

const regions = [
  box('编号', 0, 0), box('姓名', 150, 0),
  box('001', 0, 40), box('张三', 150, 40),
  box('002', 0, 80), box('李四', 150, 80),
  box('电话：13800000000', 0, 140, 200)
]

test('自动结构化提取识别规则表格与冒号字段并关联原始区域', () => {
  const result = extractStructure(regions)
  assert.equal(result.tables.length, 1)
  assert.deepEqual(result.tables[0].rows, [['编号', '姓名'], ['001', '张三'], ['002', '李四']])
  assert.deepEqual(result.tables[0].regionIndices[0], [[0], [1]])
  assert.deepEqual(result.fields, [{ key: '电话', value: '13800000000', regionIndex: 6 }])
})

test('导出 Excel 包含结构化提取修订后的表格与字段', async () => {
  const structure = extractStructure(regions)
  const file = await officeDocument({ format: 'xlsx', text: '编号\t姓名\n001\t张三', structure })
  const parts = unzipSync(new Uint8Array(file))
  const workbook = strFromU8(parts['xl/workbook.xml'])
  const strings = strFromU8(parts['xl/sharedStrings.xml'])
  assert.ok(workbook.includes('校对稿') && workbook.includes('字段') && workbook.includes('表格'))
  assert.ok(strings.includes('电话') && strings.includes('13800000000'))
  assert.ok(strings.includes('表格 1') && strings.includes('来源'))
  assert.ok(strings.includes('李四'))
})

test('表格校对窗口的网格导出仍保留合并跨度格式', async () => {
  const grid = [[{ value: '标题', span: 2 }, { value: '', span: 0 }], [{ value: 'A', span: 1 }, { value: 'B', span: 1 }]]
  const file = await officeDocument({ format: 'xlsx', text: '占位', grid })
  const parts = unzipSync(new Uint8Array(file))
  const workbook = strFromU8(parts['xl/workbook.xml'])
  const xml = strFromU8(parts['xl/worksheets/sheet1.xml'])
  assert.ok(workbook.includes('结构化结果') && !workbook.includes('校对稿'))
  assert.match(xml, /A1:B1/)
})
