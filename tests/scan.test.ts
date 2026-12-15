import { test } from 'node:test'
import assert from 'node:assert/strict'
import { automatic, defaults, directionScore, enhance, geometry, paper, project, validQuad, warp } from '../src/scan.ts'

test('透视逆变换把扫描图四角映射回原图，旋转后顺序正确', () => {
  const s = defaults()
  s.corners = [{x:.2,y:.05},{x:.91,y:.17},{x:.8,y:.88},{x:.04,y:.95}]
  for (const turn of [0,1,2,3]) {
    s.rotate = turn * 90
    const {outW:w,outH:h,matrix} = geometry(1400,900,s,980)
    const targets = [[0,0],[w,0],[w,h],[0,h]]
    targets.forEach(([x,y],i) => {
      const p = project(matrix,x,y), q = s.corners[(4+i-turn)%4]
      assert.ok(Math.abs(p.x-q.x*1400)<1e-6 && Math.abs(p.y-q.y*900)<1e-6)
    })
  }
  s.corners.reverse()
  assert.equal(validQuad(s.corners),false)
  assert.throws(()=>geometry(10,10,s,100))
})

test('还原保留原始像素，旋转 90° 不裁边，二值化仅有黑白两色', () => {
  const s=defaults()
  const data = new Uint8ClampedArray([20,40,20,255,245,230,234,255])
  const original=warp(data,2,1,geometry(2,1,s,100))
  enhance(original,2,1,s)
  assert.deepEqual(original,data)
  s.rotate=90
  const geo=geometry(2,1,s,100)
  assert.equal(geo.outW,1)
  assert.equal(geo.outH,2)
  const pixels=warp(data,2,1,geo)
  assert.deepEqual(pixels,data)
  s.binary=true
  enhance(pixels,1,2,s)
  assert.deepEqual([...pixels],[0,0,0,255,255,255,255,255])
})

test('斜拍浅色纸张自动找边，空白和低对比背景拒绝猜测', () => {
  const gray=new Uint8ClampedArray(200*120).fill(30)
  assert.equal(paper(gray,200,120),null)
  for(let y=10;y<=109;y++) for(let x=30-y/6;x<160+y/6;x++) gray[y*200+Math.round(x)]=220
  const points=paper(gray,200,120)!
  assert.ok(validQuad(points))
  assert.ok(points[0].x>points[3].x && points[1].x<points[2].x)
  assert.equal(paper(gray.map(v=>v===220?34:v),200,120),null)
})

test('暗光自动提亮并估计文字倾斜，输出尺寸受像素预算约束', () => {
  const gray = new Uint8ClampedArray(400*250).fill(90)
  for(let x=40;x<350;x++) for(let y=20;y<210;y+=20) gray[(y+Math.round(x*.08))*400+x]=10
  const auto=automatic(gray,400,250)
  assert.ok(auto.brightness>0 && Math.abs(auto.tilt+4.5)<.5)
  const geo=geometry(8000,4000,defaults(),6000)
  assert.ok(geo.outW*geo.outH<=12010000)
})

test('横置图即使能识别文字，正常横排也应优先', () => {
  const page = (x:number,y:number) => ({
    text: '课程安排', elapsed_ms: 100, orientation_angle: null,
    regions:[{text:'课程安排', confidence:.95,points:[{x:0,y:0},{x,y}]}]
  })
  assert.ok(directionScore(page(120,30))>directionScore(page(30,120)))
})
