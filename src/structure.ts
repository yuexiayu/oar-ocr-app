import type { Region } from './document.ts'

export type Cell = { value: string; ids: number[]; span: number }
export type Grid = Cell[][]
export const empty = (): Cell => ({ value: '', ids: [], span: 1 })
type Box = { left: number; right: number; y: number; height: number; text: string; id: number }

function boxes(regions: Region[]) {
  return regions.flatMap(({ points, text }, id) => {
    if (!text.trim()) return []
    const xs = points.map(p => p.x), ys = points.map(p => p.y)
    const left = Math.min(...xs), right = Math.max(...xs)
    const top = Math.min(...ys), bottom = Math.max(...ys)
    return [{ left, right, y: (top + bottom) / 2, height: bottom - top, text, id }]
  })
}

// Use the most populated baseline as the reference. Missing cells stay empty.
export function layout(regions: Region[], tolerance = .52) {
  const all = boxes(regions)
  if (all.length > 2000) throw Error('文字区域超过 2000 个，请先裁剪表格')
  const lines: Box[][] = []
  if (all.some(b => !Number.isFinite(b.y + b.left + b.right) || b.height <= 0 || b.right <= b.left)) {
    return { grid: all.map(b => [{ value: b.text, ids: [b.id], span: 1 }]), fallback: true }
  }
  for (const b of all.sort((a,b) => a.y - b.y)) {
    const row = lines.at(-1)
    if (row && b.y - row[0].y <= tolerance * Math.min(b.height, row[0].height)) row.push(b)
    else lines.push([b])
  }
  for (const line of lines) line.sort((a,b) => a.left - b.left)
  const anchors = lines.reduce((best, row) => best.length >= row.length ? best : row, [] as Box[])
  if (anchors.length > 64 || lines.length * anchors.length > 12000) throw Error('表格过大，请先裁剪或分段识别')
  const grid = lines.map(line => {
    const cells = anchors.map(empty)
    let start = 0
    line.forEach((b, i) => {
      // Reserve a column for each following box, even when two labels nearly touch.
      const last = anchors.length - line.length + i
      let col = start, score = Infinity
      for (let j = start; j <= last; j++) {
        const a = anchors[j]
        const center = (a.left + a.right)/2
        const distance = center >= b.left && center <= b.right && b.right-b.left > a.right-a.left ? -1 : Math.min(Math.abs(a.left-b.left), Math.abs(a.right-b.right),
          Math.abs(a.left+a.right-b.left-b.right)/2)
        if (distance < score) { score = distance; col = j }
      }
      let end = col
      // A box spanning multiple column centres is a possible horizontal merge.
      if ((anchors[col].left + anchors[col].right)/2 >= b.left) {
        while (end < last && (anchors[end+1].left + anchors[end+1].right)/2 <= b.right) end++
      }
      cells[col] = { value: b.text, ids: [b.id], span: end-col+1 }
      for (let j = col+1; j <= end; j++) cells[j].span = 0
      start = end + 1
    })
    return cells
  })
  return { grid, fallback: false }
}

export function split(row: Cell[], col: number) {
  for (let j = col+1; j < col+row[col].span; j++) row[j].span = 1
  row[col].span = 1
}
export function merge(row: Cell[], col: number) {
  const first = row[col], next = row[col + first.span]
  if (!first.span || !next?.span) return
  if (next.value) first.value = [first.value, next.value].filter(Boolean).join(' ')
  first.ids.push(...next.ids)
  first.span += next.span
  Object.assign(next, empty(), { span: 0 })
}

export function fields(regions: Region[], kind: 'receipt' | 'card'): Grid {
  const items = boxes(regions).map(b => ({ ...b, text:b.text.trim() }))
  function pick(label: string, pattern: RegExp, clean?: (s: string) => string): Cell[] {
    for (const b of items) {
      const match = b.text.match(pattern)
      if (!match) continue
      let value = (match[1] ?? match[2])?.trim() ?? ''
      const ids = [b.id]
      if (!value) {
        const right = items.filter(x => x.left >= b.right && Math.abs(x.y-b.y) < .6*b.height)
          .sort((a,b) => a.left-b.left)[0]
        if (right && right.left-b.right < 16*b.height) { value = right.text; ids.push(right.id) }
      }
      if (clean) value = clean(value)
      if (value) return [{ ...empty(), value: label }, { value, ids, span: 1 }]
    }
    return [{ ...empty(), value: label }, empty()]
  }
  if (kind === 'card') return [
    pick('姓名', /^(?:姓名|联系人|Name)\s*[:：]?\s*(.*)$/i),
    pick('电话', /(?<!\d)((?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}|0\d{2,3}[- ]?\d{7,8})(?!\d)/),
    pick('邮箱', /([\w.+-]+@[\w.-]+\.[a-z]{2,})/i)
  ]
  const amount = (s:string) => s.match(/^(?:人民币|RMB)?\s*[¥￥$]?\s*(-?\d[\d,]*(?:\.\d+)?)/i)?.[1] ?? ''
  const paid = pick('金额', /^(?:实付|支付金额)(?:金额)?\s*[:：]?\s*(.*)$/, amount)
  return [
    pick('商家', /^(?:商家|商户|店名|门店|销售方)(?:名称)?\s*[:：]?\s*(.*)$|^(.+店)$/),
    pick('日期', /((?:19|20)\d{2}[-./年]\d{1,2}[-./月]\d{1,2}日?)/),
    paid[1].value ? paid : pick('金额', /^(?:合计|总计|总额|应付|Total)(?:金额)?\s*[:：]?\s*(.*)$/i, amount)
  ]
}
