import { test } from 'node:test'
import assert from 'node:assert/strict'
import { strFromU8, unzipSync } from 'fflate'
import { fields, layout, merge, split } from '../src/structure.ts'
import { officeDocument } from '../src/office.ts'

function box(text:string,x=0,y=0,w=40) {
  return {text,confidence:.95,points:[{x,y},{x:x+w,y:y+20}]}
}
const sample = [box('=2+2',201,80),box('编号',0,40),box('数量',100,42),box('备注',200,40),
  box('0012',0,80),box('实验记录',0,0,245)]

test('乱序无框表保留空列、原框索引并推测跨列标题',()=>{
  const {grid} = layout(sample)
  assert.deepEqual(grid.map(row=>row.map(c=>c.value)),[['实验记录','',''],['编号','数量','备注'],['0012','','=2+2']])
  assert.deepEqual(grid[0].map(c=>c.span),[3,0,0])
  assert.deepEqual(grid[2][2].ids,[0])
  split(grid[0],0)
  merge(grid[1],0)
  merge(grid[1],0)
  assert.deepEqual(grid[1][0],{value:'编号 数量 备注',span:3,ids:[1,2,3]})
  split(grid[1],0)
  assert.deepEqual(grid[1].map(c=>c.span),[1,1,1])
})
test('缺失坐标保留原序，超大输入拒绝展开',()=>{
  assert.equal(layout([{text:'行',points:[],confidence:null}]).fallback,true)
  assert.throws(()=>layout(Array(2001).fill(box('格'))))
  assert.equal(layout([box('A'),box('B',80,13)],.85).grid.length,1)
})
test('票据优先实付，分框标签就近匹配，缺失留空',()=>{
  const rows = fields([box('春风书店'),box('日期 2026年5月2日',0,30),box('合计：20',0,60),
    box('实付',0,90),box('￥18.00',150,90)],'receipt')
  assert.deepEqual(rows.map(r=>r[1].value),['春风书店','2026年5月2日','18.00'])
  assert.deepEqual(rows[2][1].ids,[3,4])
  assert.deepEqual(fields([box('商户名称：文具社'),box('Total: 12.50')],'receipt').map(r=>r[1].value),['文具社','','12.50'])
})
test('名片提取手机号、座机和邮箱，不臆测姓名',()=>{
  assert.deepEqual(fields([box('姓名：李明'),box('138 0000 0000'),box('a+b@example.org')],'card').map(r=>r[1].value),
    ['李明','138 0000 0000','a+b@example.org'])
  assert.deepEqual(fields([box('经理'),box('电话 010-12345678')],'card').map(r=>r[1].value),['','010-12345678',''])
})
test('结构化 Excel 保留跨度、编号和公式样式文本',async()=>{
  const file=await officeDocument({format:'xlsx',text:'表格',grid:layout(sample).grid})
  const parts=unzipSync(new Uint8Array(file))
  const xml=strFromU8(parts['xl/worksheets/sheet1.xml'])
  assert.match(xml,/A1:C1/)
  assert.doesNotMatch(xml,/<f>/)
  const strings=strFromU8(parts['xl/sharedStrings.xml'])
  assert.ok(strings.includes('0012') && strings.includes('=2+2'))
})
