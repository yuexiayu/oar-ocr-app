import { test } from 'node:test'
import assert from 'node:assert/strict'
import { strFromU8, unzipSync } from 'fflate'
import { officeDocument, worksheets } from '../src/office.ts'

const text = '  通知 & <课程>  \r\n\r\n学号：00123\n=2+3\n00042\t智能媒体\n'
const regions = [{ text: '仅限原文', confidence: 0.912, points: [{ x: 1, y: 2 }] }]

test('DOCX 正文保留可编辑段落、空行、缩进和制表符', async () => {
  const file = await officeDocument({ format: 'docx', text })
  const xml = strFromU8(unzipSync(new Uint8Array(file))['word/document.xml'])
  assert.equal(xml.match(/<w:p>/g)?.length, 6)
  assert.ok(xml.includes('  通知 &amp; &lt;课程&gt;  '))
  assert.ok(xml.includes('00123'))
  assert.ok(xml.includes('<w:tab/>'))
})

test('XLSX 分表并以文本保存编号、公式样式字符串，仅在选择时附带原始区域', async () => {
  for (const include of [false, true]) {
    const file = await officeDocument({ format: 'xlsx', text, regions: include ? regions : undefined })
    const parts = unzipSync(new Uint8Array(file))
    const strings = strFromU8(parts['xl/sharedStrings.xml'])
    const workbook = strFromU8(parts['xl/workbook.xml'])
    assert.ok(strings.includes('>00123<') && strings.includes('>00042<') && strings.includes('>=2+3<'))
    assert.equal(strings.includes('仅限原文'), include)
    assert.equal(workbook.includes('原始区域'), include)
    assert.ok(workbook.includes('校对稿') && workbook.includes('字段') && workbook.includes('表格'))
    const draft = strFromU8(parts['xl/worksheets/sheet1.xml'])
    assert.doesNotMatch(draft, /<f[ >]/)
    assert.match(draft, /r="B5"[^>]*t="s"/)
    assert.match(draft, /ySplit="1"/)
  }
})

test('Excel 超长单元格按原行号续写，保留代理对和完整内容', () => {
  const long = '一'.repeat(32766) + '😀结束'
  const rows = worksheets([long])[0].data.slice(1)
  assert.deepEqual(rows.map(row => row[0]), [1, 1])
  const values = rows.map(row => (row[1] as { value: string }).value)
  assert.equal(values.join(''), long)
  assert.equal(values[1], '😀结束')
})

test('导出前明确提示 XML 非法字符和 Excel 宽表限制', async () => {
  await assert.rejects(officeDocument({ format: 'docx', text: '测\u0000试' }), /控制字符/)
  assert.throws(() => worksheets(['\t'.repeat(16383)]), /列数/)
})
