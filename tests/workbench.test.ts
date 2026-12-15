import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPinia } from 'pinia'
import type { Page } from '../src/document.ts'

const jobs: { id: string, resolve: (value: Page) => void, reject: (e: Error) => void }[] = []
const cancelled: string[] = []

// Use the real desktop bridge, with controlled IPC response timing.
Object.assign(globalThis, {
  isTauri: true,
  window: {
    confirm: () => true,
    __TAURI_INTERNALS__: {
      async invoke(cmd: string, args: any, opts: any) {
        if (cmd === 'cancel_ocr') return cancelled.push(args.jobId)
        assert.equal(cmd, 'recognize')
        assert.ok(args instanceof ArrayBuffer)
        assert.equal(opts.headers['x-image-ext'], 'png')
        return new Promise<Page>((resolve, reject) => {
          jobs.push({ id: opts.headers['x-job-id'], resolve, reject })
        })
      }
    }
  }
})
const { useWorkbench } = await import('../src/workbench.ts')
const tick = () => new Promise<void>(resolve => setImmediate(resolve))
const result = (text: string): Page => ({ text, regions: [], orientation_angle: null, elapsed_ms: 20 })
const file = new File(['image'], '通知.png')

test('取消后立即重试，迟到的结果不能覆盖新稿或结束下一次任务', async () => {
  const doc = useWorkbench(createPinia())
  doc.ask = async () => true
  doc.select(file)
  const first = doc.run()
  await tick()
  const old = jobs.at(-1)!
  doc.cancel()
  assert.ok(old.id)
  assert.equal(cancelled.at(-1), old.id)
  assert.equal(doc.busy, false)
  const second = doc.run()
  await tick()
  const next = jobs.at(-1)!
  assert.notEqual(next.id, old.id)
  old.resolve(result('旧结果'))
  await first
  assert.equal(doc.busy, true)
  assert.equal(doc.draft, '')
  next.resolve(result('新结果'))
  await second
  assert.equal(doc.draft, '新结果')
  assert.equal(doc.busy, false)
  URL.revokeObjectURL(doc.preview)
})

test('取消重新识别保留手改稿，旧任务失败不弹错，读图时取消不提交', async () => {
  const doc = useWorkbench(createPinia())
  doc.ask = async () => true
  doc.select(file)
  const initial = doc.run()
  await tick()
  jobs.at(-1)!.resolve(result('原文'))
  await initial
  doc.draft = '已校对'
  const retry = doc.run()
  await tick()
  doc.cancel()
  jobs.at(-1)!.reject(new Error('已取消识别'))
  await retry
  assert.equal(doc.error, '')
  assert.equal(doc.draft, '已校对')
  assert.equal(doc.page?.text, '原文')
  const count = jobs.length
  doc.draft = '原文'
  const reading = doc.run()
  doc.cancel()
  await reading
  assert.equal(jobs.length, count)
  URL.revokeObjectURL(doc.preview)
})

test('同名图片顺序执行，损坏文件不阻断，重试跳过成功项并保留校对稿', async () => {
  const doc = useWorkbench(createPinia())
  doc.ask = async () => true
  doc.add([file, new File(['bad'], 'bad.png'), file, new File(['no'], 'test.txt')])
  assert.equal(doc.items.length, 3)
  assert.match(doc.warning, /跳过 1/)
  const count = jobs.length
  const batch = doc.run()
  await tick()
  assert.equal(jobs.length, count + 1)
  jobs.at(-1)!.resolve(result('首张'))
  await tick()
  jobs.at(-1)!.reject(new Error('无法解码'))
  await tick()
  jobs.at(-1)!.resolve(result('末张'))
  await batch
  assert.equal(doc.failed, 1)
  assert.equal(doc.completed.length, 2)
  doc.draft = '已校对'
  doc.focus(doc.items[2])
  assert.equal(doc.draft, '末张')
  const retry = doc.run()
  await tick()
  assert.equal(jobs.length, count + 4)
  jobs.at(-1)!.resolve(result('重试完成'))
  await retry
  assert.equal(doc.failed, 0)
  doc.focus(doc.items[0])
  assert.equal(doc.draft, '已校对')
  doc.ask = async () => false
  await doc.remove(doc.items[0])
  await doc.clear()
  assert.equal(doc.items.length, 3)
  doc.ask = async () => true
  await doc.remove(doc.items[0])
  assert.equal(doc.draft, '重试完成')
  await doc.clear()
  assert.equal(doc.preview, '')
})

test('取消批量任务时保留已完成项，迟到的结果不会启动下一张', async () => {
  const doc = useWorkbench(createPinia())
  doc.ask = async () => true
  doc.add([file, file, file])
  const batch = doc.run()
  await tick()
  jobs.at(-1)!.resolve(result('完成'))
  await tick()
  const count = jobs.length
  doc.cancel()
  jobs.at(-1)!.resolve(result('丢弃'))
  await batch
  assert.equal(jobs.length, count)
  assert.deepEqual(doc.items.map(item => item.state), ['done', 'pending', 'pending'])
  await doc.clear()
})

test('修订只能应用到当前快照，撤销恢复人工稿，重新编辑后清除旧撤销状态',async()=>{
  const doc=useWorkbench(createPinia())
  doc.select(file)
  const run=doc.run()
  await tick()
  jobs.at(-1)!.resolve(result('初稿'))
  await run
  doc.draft='手改稿'
  assert.equal(doc.revise('初稿','过期'),false)
  assert.ok(doc.revise('手改稿','已修订'))
  assert.equal(doc.page?.text,'初稿')
  doc.undoReview()
  assert.equal(doc.draft,'手改稿')
  doc.revise('手改稿','新修订')
  doc.draft='继续编辑'
  doc.undoReview()
  assert.equal(doc.draft,'继续编辑')
  URL.revokeObjectURL(doc.preview)
})
