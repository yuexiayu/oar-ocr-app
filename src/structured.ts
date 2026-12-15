import type { Region } from './document.ts'

export interface StructuredField {
  key: string
  value: string
  regionIndex: number
}

export interface StructuredTable {
  id: string
  rows: string[][]
  regionIndices: number[][][]
}

export interface StructuredData {
  fields: StructuredField[]
  tables: StructuredTable[]
}

interface Box {
  index: number
  text: string
  x0: number
  x1: number
  y0: number
  y1: number
  cy: number
  height: number
}

interface VisualRow {
  boxes: Box[]
  cy: number
  height: number
}

interface Anchor {
  x: number
  edge: 'start' | 'center' | 'end'
  positions: number[]
  rows: Set<number>
}

export function emptyStructure(): StructuredData {
  return { fields: [], tables: [] }
}

function median(values: number[]) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function boxOf(region: Region, index: number): Box | undefined {
  const points = region.points.filter(point => Number.isFinite(point.x) && Number.isFinite(point.y))
  const text = region.text.trim().replace(/\s+/gu, ' ')
  if (!text || points.length < 3) return
  const xs = points.map(point => point.x)
  const ys = points.map(point => point.y)
  const x0 = Math.min(...xs), x1 = Math.max(...xs)
  const y0 = Math.min(...ys), y1 = Math.max(...ys)
  if (x1 <= x0 || y1 <= y0) return
  return { index, text, x0, x1, y0, y1, cy: (y0 + y1) / 2, height: y1 - y0 }
}

function visualRows(boxes: Box[], typicalHeight: number): VisualRow[] {
  const rows: VisualRow[] = []
  for (const box of [...boxes].sort((a, b) => a.cy - b.cy || a.x0 - b.x0)) {
    const row = rows.at(-1)
    const threshold = row ? Math.max(3, Math.min(row.height, box.height) * 0.58) : 0
    if (row && Math.abs(box.cy - row.cy) <= threshold) {
      row.boxes.push(box)
      row.cy = median(row.boxes.map(item => item.cy))
      row.height = median(row.boxes.map(item => item.height))
    } else {
      rows.push({ boxes: [box], cy: box.cy, height: box.height || typicalHeight })
    }
  }
  for (const row of rows) row.boxes.sort((a, b) => a.x0 - b.x0)
  return rows
}

function anchorsFor(rows: VisualRow[], tolerance: number): Anchor[] {
  const anchors: Anchor[] = []
  rows.forEach((row, rowIndex) => {
    for (const box of row.boxes) {
      for (const [edge, position] of [
        ['start', box.x0],
        ['center', (box.x0 + box.x1) / 2],
        ['end', box.x1]
      ] as const) {
        let best: Anchor | undefined
        let distance = Infinity
        for (const anchor of anchors) {
          const current = Math.abs(position - anchor.x)
          if (anchor.edge === edge && current <= tolerance && current < distance) {
            best = anchor
            distance = current
          }
        }
        if (!best) {
          best = { x: position, edge, positions: [], rows: new Set() }
          anchors.push(best)
        }
        best.positions.push(position)
        best.rows.add(rowIndex)
        best.x = median(best.positions)
      }
    }
  })
  return anchors.filter(anchor => anchor.rows.size >= 2).sort((a, b) => a.x - b.x)
}

function nearestAnchor(box: Box, anchors: Anchor[], tolerance: number) {
  let selected = -1
  let distance = Infinity
  anchors.forEach((anchor, index) => {
    const position = anchor.edge === 'start' ? box.x0
      : anchor.edge === 'end' ? box.x1 : (box.x0 + box.x1) / 2
    const current = Math.abs(position - anchor.x)
    if (current < distance) {
      selected = index
      distance = current
    }
  })
  return distance <= tolerance * 1.75 ? selected : -1
}

function detectTables(regions: Region[]): StructuredTable[] {
  const boxes = regions.map(boxOf).filter((box): box is Box => !!box)
  const typicalHeight = median(boxes.map(box => box.height))
  if (!typicalHeight) return []
  const rows = visualRows(boxes, typicalHeight)
  const maxRowGap = typicalHeight * 2.7
  const groups: VisualRow[][] = []
  let group: VisualRow[] = []
  for (const row of rows) {
    const previous = group.at(-1)
    if (previous && row.cy - previous.cy > maxRowGap) {
      if (group.length >= 2) groups.push(group)
      group = []
    }
    group.push(row)
  }
  if (group.length >= 2) groups.push(group)

  const tables: StructuredTable[] = []
  for (const candidate of groups) {
    const rowHeight = median(candidate.map(row => row.height)) || typicalHeight
    const tolerance = Math.max(4, rowHeight * 0.85)
    const anchors = anchorsFor(candidate, tolerance)
    if (anchors.length < 2) continue

    const mappedRows: { text: string; indices: number[]; distance: number }[][][] = []
    for (const row of candidate) {
      const cells: { text: string; indices: number[]; distance: number }[][] = anchors.map(() => [])
      for (const box of row.boxes) {
        const column = nearestAnchor(box, anchors, tolerance)
        if (column >= 0) cells[column].push({
          text: box.text,
          indices: [box.index],
          distance: Math.abs((anchors[column].edge === 'start' ? box.x0
            : anchors[column].edge === 'end' ? box.x1 : (box.x0 + box.x1) / 2) - anchors[column].x)
        })
      }
      mappedRows.push(cells)
    }

    const activeColumns = anchors.map((_, column) => column).filter(column =>
      mappedRows.filter(row => row[column].length > 0).length >= 2)
    if (activeColumns.length < 2) continue
    const tableRows: string[][] = []
    const tableRegionIndices: number[][][] = []
    let multiCellRows = 0
    for (const cells of mappedRows) {
      const active = activeColumns.map(column => cells[column])
      const occupied = active.filter(column => column.length > 0).length
      if (occupied < 2) continue
      multiCellRows++
      tableRows.push(active.map(column => column
        .sort((a, b) => a.distance - b.distance)
        .map(cell => cell.text)
        .join(' ')))
      tableRegionIndices.push(active.map(column => column.flatMap(cell => cell.indices)))
    }

    if (multiCellRows < 2 || tableRows.length < 2) continue
    tables.push({ id: 'table-' + (tables.length + 1), rows: tableRows, regionIndices: tableRegionIndices })
  }
  return tables
}

function extractFields(regions: Region[]): StructuredField[] {
  const fields: StructuredField[] = []
  regions.forEach((region, regionIndex) => {
    const text = region.text.trim()
    const match = text.match(/^([^:：\t]{1,32}?)\s*[:：]\s*(.+)$/u)
    if (!match) return
    const key = match[1].trim()
    const value = match[2].trim()
    if (!key || !value || /^\d+(?:\.\d+)?$/u.test(key)) return
    fields.push({ key, value, regionIndex })
  })
  return fields
}

export function extractStructure(regions: Region[]): StructuredData {
  return { fields: extractFields(regions), tables: detectTables(regions) }
}
