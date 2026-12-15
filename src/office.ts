import type { Row, CellObject } from 'write-excel-file/universal-single-thread'
import type { Region } from './document.ts'

export interface OfficeRequest {
  grid?: { value: string; span: number }[][]
  format: 'docx' | 'xlsx'
  text: string
  regions?: Region[]
}

function xmlText(text: string) {
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/u.test(text)) {
    throw Error('正文中有 Office 不支持的控制字符，请删除后重试，或另存为 TXT')
  }
  return text
}

async function word(lines: string[]) {
  const { Document, Paragraph, TextRun, Packer, PageNumber, Footer, Tab } = await import('docx')
  const doc = new Document({
    creator: '智能图像文字检测与识别系统',
    styles: { default: { document: {
      run: { font: { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: 'Microsoft YaHei' }, size: 23 },
      paragraph: { spacing: { after: 100, line: 360 } }
    } } },
    sections: [{
      properties: { page: {
        size: { width: 11906, height: 16838 },
        margin: { top: 1200, right: 1250, bottom: 1200, left: 1250 }
      } },
      children: lines.map(line => new Paragraph({
        children: [new TextRun({ children: line.split('\t').flatMap((part, i) =>
          i ? [new Tab(), part] : [part]) })]
      })),
      footers: { default: new Footer({ children: [new Paragraph({
        alignment: 'center',
        children: [new TextRun({ children: [PageNumber.CURRENT], color: '65758A', size: 18 })]
      })] }) }
    }]
  })
  return Packer.toArrayBuffer(doc)
}

// Excel cells are limited to 32,767 characters. Keep the original line number
// on every continuation and never split the two UTF-16 units of one character.
function chunks(value: string): string[] {
  const parts: string[] = []
  let start = 0
  while (value.length - start > 32767) {
    let end = start + 32767
    if (/[\uD800-\uDBFF]/.test(value[end - 1])) end--
    parts.push(value.slice(start, end))
    start = end
  }
  parts.push(value.slice(start))
  return parts
}

function cell(value: string): CellObject {
  return { type: String, value: xmlText(value), wrap: true, alignVertical: 'top' }
}

function sheet(sheet: string, names: string[], widths: number[], rows: Row[]) {
  if (rows.length >= 1048576) throw Error('超出 Excel 工作表行数上限，请分段导出')
  const header: Row = names.map(value => ({
    type: String, value, backgroundColor: '#244E99', textColor: '#FFFFFF',
    fontWeight: 'bold', height: 24, alignVertical: 'center'
  }))
  return { sheet, stickyRowsCount: 1, columns: widths.map(width => ({ width })), data: [header, ...rows] }
}

export function worksheets(lines: string[], regions?: Region[]) {
  const draft: Row[] = [], fields: Row[] = [], table: Row[] = []
  let width = 0
  lines.forEach((line, i) => {
    const number = i + 1
    for (const part of chunks(line)) draft.push([number, cell(part)])
    if (line.includes('\t')) {
      const values = line.split('\t')
      if (values.length >= 16384) throw Error('制表符分隔的列数超出 Excel 上限，请分段导出')
      width = Math.max(width, values.length)
      const columns = values.map(chunks)
      const depth = Math.max(...columns.map(c => c.length))
      for (let j = 0; j < depth; j++) table.push([number, ...columns.map(c => cell(c[j] ?? ''))])
    } else {
      const pair = line.match(/^\s*([^:：\s][^:：]{0,39}?)\s*[:：]\s*(.+)$/u)
      if (pair && !/^\d+$/.test(pair[1]) && !pair[2].startsWith('//')) {
        for (const part of chunks(pair[2])) fields.push([number, cell(pair[1]), cell(part)])
      }
    }
  })
  const sheets = [sheet('校对稿', ['行号', '校对文字'], [10, 84], draft)]
  if (fields.length) sheets.push(sheet('字段', ['行号', '字段名', '字段值'], [10, 24, 54], fields))
  if (table.length) sheets.push(sheet('表格', ['行号', ...Array.from({ length: width }, (_, i) => '列 ' + (i + 1))],
    [10, ...Array(width).fill(24)], table))
  if (regions?.length) {
    const rows: Row[] = []
    regions.forEach(({ text, confidence, points }, i) => {
      const coords = points.map(p => p.x + ',' + p.y).join('  ')
      for (const part of chunks(text)) rows.push([
        i + 1, cell(part), confidence == null ? null : { type: Number, value: confidence, format: '0.00%' }, cell(coords)
      ])
    })
    sheets.push(sheet('原始区域', ['区域', '原始识别文字', '置信度', '顶点坐标（像素）'], [10, 56, 15, 60], rows))
  }
  return sheets
}

export async function officeDocument(request: OfficeRequest): Promise<ArrayBuffer> {
  const lines = xmlText(request.text).split(/\r\n?|\n/)
  if (request.format === 'docx') return word(lines)
  const { default: write } = await import('write-excel-file/universal-single-thread')
  const rows = request.grid
  if (rows?.some(row => row.some(c => c.value.length > 32767))) throw Error('单元格过长，请拆分后导出')
  const sheets = rows?.length ? [{
    sheet: '结构化结果', columns: rows[0].map(() => ({ width: 24 })),
    data: rows.map(row => row.map(c => c.span ? { ...cell(c.value), columnSpan: c.span } : null))
  }] : worksheets(lines, request.regions)
  return write(sheets, { fontFamily: 'Microsoft YaHei', fontSize: 11 }).toArrayBuffer()
}
