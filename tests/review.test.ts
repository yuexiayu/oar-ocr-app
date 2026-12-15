import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changedSpan, lowScores, candidateCheck, targetLine, rectangle, applyEdits, localEdits, modelEdits } from '../src/review.ts'

const region = (text:string, confidence:number|null) => ({text,confidence,points:[]})

test('低分队列按置信度升序，缺分和阈值相等的行不自动重试', () => {
  const rows = [.74,null,.75,.2,.87,0].map(score=>region('字',score))
  assert.deepEqual(lowScores(rows),[5,3,0])
  assert.deepEqual(lowScores(rows,.9),[5,3,0,2,4])
})

test('手改后重复行不猜位置，未修改时保留重复行序号',()=>{
  const rows=[region('甲',.5),region('',null),region('甲',.6),region('乙',.7)]
  assert.equal(targetLine(rows,2,'甲\n甲\n乙'),1)
  assert.equal(targetLine(rows,2,'甲\n修订\n乙'),-1)
  assert.equal(targetLine(rows,3,'第一行\n乙'),1)
  assert.equal(targetLine(rows,0,'已修改'),-1)
})

test('局部重试对数值变更、多行及缺分单独提示，反向框选坐标正确',()=>{
  const original=region('2026-12-16',.55)
  assert.match(candidateCheck(original,'2026-12-18',.99,1),/数字/)
  assert.match(candidateCheck(original,'分行',null,2),/多行/)
  assert.match(candidateCheck(original,'日期2026-12-16',null,1),/缺少/)
  assert.deepEqual(rectangle({x:24,y:16},{x:2,y:3})[0],{x:2,y:3})
  assert.throws(()=>rectangle({x:0,y:0},{x:1,y:5}))
})

test('离线建议逐条选择，长度变化不影响后续位置',()=>{
  const source='联糸：1O2，，\n按扭'
  const edits=localEdits(source)
  assert.equal(applyEdits(source,[]),source)
  assert.equal(applyEdits(source,edits),'联系：102，按钮')
  assert.equal(applyEdits(source,edits.filter(e=>e.before!=='1O2')),'联系：1O2，按钮')
  assert.throws(()=>applyEdits('过期',edits))
})

test('AI 原文必须在指定行唯一匹配，允许跨行，不允许重叠或虚构',()=>{
  const source='甲甲\n实验\n时间'
  const edit={line:2,before:'实验\n时间',after:'实验时间',reason:'断行'}
  assert.equal(applyEdits(source,modelEdits(JSON.stringify([edit]),source)),'甲甲\n实验时间')
  for(const data of [[{...edit,line:1,before:'甲'}],[{...edit,line:3}],[edit,edit],[{...edit,before:'乙'}],{}]){
    assert.throws(()=>modelEdits(JSON.stringify(data),source))
  }
})

test('差异高亮只包含替换部分，保留完整 Unicode 字符',()=>{
  assert.deepEqual(changedSpan('编号 1O2','编号 102'),{removed:'O',added:'0'})
  assert.deepEqual(changedSpan('检查😀','检查😁'),{removed:'😀',added:'😁'})
  assert.deepEqual(changedSpan('甲乙','甲和乙'),{removed:'',added:'和'})
})
