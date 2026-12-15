import type { Region } from './document.ts'
import type { Point } from './scan.ts'

export interface Edit {
  start: number
  line: number
  before: string
  after: string
  reason: string
}

export function lowScores(regions: Region[], limit = .75) {
  return regions.map((region,index) => ({region,index}))
    .filter(({region}) => region.confidence != null && region.confidence < limit)
    .sort((a,b) => a.region.confidence! - b.region.confidence!)
    .map(entry => entry.index)
}

// Always apply offsets against the same snapshot, even when earlier replacements change length.
export function applyEdits(text: string, edits: Edit[]) {
  let result = '', offset = 0
  for (const edit of [...edits].sort((a,b) => a.start-b.start)) {
    if (edit.start < offset || !edit.before || !text.startsWith(edit.before,edit.start)) throw Error('修改位置发生变化，请重新校对')
    result += text.slice(offset,edit.start) + edit.after
    offset = edit.start + edit.before.length
  }
  return result + text.slice(offset)
}

export function localEdits(text: string): Edit[] {
  const edits: Edit[] = []
  let offset = 0
  const lines = text.split('\n')
  for (let i=0;i<lines.length && edits.length<100;i++) {
    const line = lines[i]
    const pattern = /[0-9]+[OoIl][0-9]+|[，。、；：]{2,}|[\u4e00-\u9fff][ \t]+(?=[\u4e00-\u9fff])|帐户|登路|按扭|联糸|时侯/gu
    for (const match of line.matchAll(pattern)) {
      if (edits.length>=100) break
      const before = match[0]
      const words: Record<string,string> = {帐户:'账户',登路:'登录',按扭:'按钮',联糸:'联系',时侯:'时候'}
      let after = words[before] ?? before[0], reason = words[before] ? '疑似错别字' : '重复标点'
      if (/^\d/.test(before)) {
        after = before.replace(/[Oo]/g,'0').replace(/[Il]/g,'1')
        reason = '数字中夹有相似字母，请核对编号'
      } else if (/\s/.test(before)) reason = '汉字间多余空格'
      else if (!words[before] && ![...before].every(c=>c===before[0])) continue
      edits.push({start:offset+match.index,line:i+1,before,after,reason})
    }
    offset += line.length+1
    if (edits.length<100 && /[，、（]$/.test(line) && /^[\u4e00-\u9fff]/.test(lines[i+1] ?? '')) {
      edits.push({start:offset-1,line:i+1,before:'\n',after:'',reason:'标点后疑似断行，合并下一行'})
    }
  }
  return edits
}

export function modelEdits(raw: string, source: string): Edit[] {
  const data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''))
  if (!Array.isArray(data) || data.length>30) throw Error('纠错结果格式不符')
  const lines = source.split('\n')
  const edits: Edit[] = []
  for (const item of data) {
    const {line,before,after,reason} = item ?? {}
    if (!Number.isInteger(line) || line<1 || line>lines.length || typeof before!=='string' ||
      typeof after!=='string' || !before || before===after || typeof reason!=='string' ||
      after.length>before.length+200) throw Error('建议字段无效')
    const offset = lines.slice(0,line-1).reduce((n,s)=>n+s.length+1,0)
    const start = source.indexOf(before,offset)
    const second = source.indexOf(before,start+1)
    if (start<offset || start>offset+lines[line-1].length ||
        (second!==-1 && second<=offset+lines[line-1].length)) throw Error('建议未能唯一匹配原文')
    edits.push({line,before,after,reason,start})
  }
  applyEdits(source,edits)
  return edits
}

export function targetLine(regions: Region[], index: number, draft: string) {
  const text = regions[index]?.text
  if (!text) return -1
  const lines = regions.map(r=>r.text).filter(Boolean)
  if (lines.join('\n')===draft) return regions.slice(0,index).filter(r=>r.text).length
  const current = draft.split('\n')
  const pos = current.indexOf(text)
  return current.lastIndexOf(text)===pos && lines.filter(t=>t===text).length===1 ? pos : -1
}

export function rectangle(a: Point,b: Point): Point[] {
  const left=Math.min(a.x,b.x), right=Math.max(a.x,b.x)
  const top=Math.min(a.y,b.y), bottom=Math.max(a.y,b.y)
  if (right-left<4 || bottom-top<4) throw Error('选区太小，请重新拖动框选')
  return [{x:left,y:top},{x:right,y:top},{x:right,y:bottom},{x:left,y:bottom}]
}

export function candidateCheck(original: Region | undefined, text: string, score: number | null, rows: number) {
  if (!text.trim()) return '未读到文字，请调整选框'
  if (rows!==1) return '识别到多行，请人工核对'
  if (!original) return '手动补框，请核对插入位置'
  if (text===original.text) return '与原始识别一致'
  const fields = (v:string) => v.match(/\d+(?:[.:/-]\d+)*/g)?.join('|') ?? ''
  if (fields(text)!==fields(original.text)) return '数字或日期有变化，请重点核对'
  if (score==null || original.confidence==null) return '缺少可比分数，请人工核对'
  return score-original.confidence>=.05 ? '分数提高至少 5 个百分点，建议复核' : '分数提升有限，请人工核对'
}

// Trim unchanged edges for the inline comparison without splitting surrogate pairs.
export function changedSpan(original: string, candidate: string) {
  const a = Array.from(original), b = Array.from(candidate)
  let start=0, end=0
  while(start<a.length && start<b.length && a[start]===b[start]) start++
  while(end<a.length-start && end<b.length-start && a[a.length-end-1]===b[b.length-end-1]) end++
  return { removed:a.slice(start,a.length-end).join(''), added:b.slice(start,b.length-end).join('') }
}
