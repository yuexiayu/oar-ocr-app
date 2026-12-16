import { computed, ref, shallowReactive, shallowRef, watch } from 'vue'
import { confirmAction } from './confirm.ts'
import { defineStore } from 'pinia'
import { imageExtension, type Page } from './document.ts'
import { desktop, recognize } from './bridge.ts'
import { archive, erase, readImage, saveDraft, saveStructure, type RecordData } from './history.ts'
import { emptyStructure, extractStructure, type StructuredData } from './structured.ts'

type State = 'pending' | 'running' | 'done' | 'failed'
interface Item {
  id: string
  file: File
  state: State
  page?: Page
  draft: string
  structure: StructuredData
  structureEdited: boolean
  error: string
  record?: string
  undo?: string
}

export const useWorkbench = defineStore('workbench', () => {
  const ask = shallowRef(confirmAction)
  const items = shallowRef<Item[]>([])
  const active = shallowRef<Item>()
  const file = computed(() => active.value?.file)
  const page = computed(() => active.value?.page)
  const structure = computed(() => active.value?.structure ?? emptyStructure())
  const preview = ref('')
  const dimensions = ref({ width: 0, height: 0 })
  const selected = ref(-1)
  const message = ref('')
  const warning = ref('')
  const error = computed(() => active.value?.error ?? '')
  const busy = ref(false)
  const progress = ref('')
  let current: AbortController | undefined
  let saving = false
  let stopAfterSave = false
  const remember = ref(desktop && typeof indexedDB !== 'undefined' && localStorage.getItem('ocr.history') !== 'off')
  watch(remember, enabled => localStorage.setItem('ocr.history', enabled ? 'on' : 'off'))
  const draft = computed({
    get: () => active.value?.draft ?? '',
    set: (text: string) => {
      const item = active.value
      if (!item || busy.value) return
      item.undo = undefined
      item.draft = text
      const id = item.record
      if (remember.value && id) {
        void saveDraft(id, text).then(saved => {
          if (!saved && item.record === id) item.record = undefined
        }).catch(() => { warning.value = '校对稿未能写入历史，请及时导出' })
      }
    }
  })
  function revise(previous: string, next: string) {
    if (!active.value || busy.value || draft.value !== previous || previous === next) return false
    draft.value = next
    active.value.undo = previous
    return true
  }

  function undoReview() {
    if (active.value?.undo !== undefined) draft.value = active.value.undo
  }

  const edited = computed(() => page.value !== undefined &&
    (page.value.text !== draft.value || !!active.value?.structureEdited))
  const waiting = computed(() => items.value.filter(x => x.state === 'pending' || x.state === 'failed'))
  const completed = computed(() => items.value.filter(x => x.state === 'done'))
  const failed = computed(() => items.value.filter(x => x.state === 'failed').length)

  function focus(item?: Item) {
    if (item === active.value) return
    if (preview.value) URL.revokeObjectURL(preview.value)
    active.value = item
    preview.value = item ? URL.createObjectURL(item.file) : ''
    dimensions.value = { width: 0, height: 0 }
    selected.value = -1
    message.value = ''
  }

  function add(files: File[]) {
    if (busy.value) return
    const added: Item[] = []
    const rejected: string[] = []
    for (const file of files) {
      try {
        imageExtension(file)
        added.push(shallowReactive<Item>({ id: crypto.randomUUID(), file, state: 'pending', draft: '',
          structure: emptyStructure(), structureEdited: false, error: '' }))
      } catch (e) { rejected.push(file.name + ' ' + String(e)) }
    }
    warning.value = rejected.length ? '已跳过 ' + rejected.length + ' 张，' + rejected[0] : ''
    if (!added.length) return
    items.value = [...items.value, ...added]
    focus(added[0])
  }

  async function addScan(image: File, result?: Page) {
    if (busy.value) return
    imageExtension(image)
    add([image])
    const item = active.value!
    if (result) {
      item.page = result
      item.draft = result.text
      item.structure = extractStructure(result.regions)
      item.structureEdited = false
      item.state = 'done'
      if (remember.value) {
        try { item.record = await archive(image, result, item.structure) }
        catch { warning.value = '扫描副本未写入历史，请及时导出' }
      }
    }
  }

  async function remove(item: Item) {
    if (busy.value || !items.value.includes(item)) return
    if (item.page && (item.draft !== item.page.text || item.structureEdited) &&
      !await ask.value('移除此图和当前校对稿或结构化数据？', '移除')) return
    const index = items.value.indexOf(item)
    items.value = items.value.filter(x => x !== item)
    if (active.value === item) focus(items.value[Math.min(index, items.value.length - 1)])
  }

  async function clear() {
    if (busy.value || !await ask.value('清空图片列表和当前校对稿？已保存的历史记录会保留。', '清空列表')) return
    items.value = []
    focus()
    warning.value = ''
  }

  async function restore(record: RecordData) {
    const found = items.value.find(x => x.record === record.id)
    if (found) { focus(found); return }
    const image = await readImage(record.id)
    if (!image) throw Error('未找到历史原图，请刷新列表')
    const item = shallowReactive<Item>({ id: crypto.randomUUID(), file: image, page: record.page,
      record: record.id, draft: record.draft, structure: record.structure ?? extractStructure(record.page.regions),
      structureEdited: false, state: 'done', error: '' })
    items.value = [...items.value, item]
    focus(item)
  }

  async function forget(id?: string) {
    await erase(id)
    for (const item of items.value) {
      if (!id || id === item.record) item.record = undefined
    }
  }

  async function run(onlyCurrent = false) {
    if (busy.value || !active.value) return
    const targets = onlyCurrent ? [active.value] : waiting.value.length ? waiting.value : items.value
    if (targets.length > 1 && !waiting.value.length) {
      if (!await ask.value('全部重新识别？成功后将覆盖列表中的校对稿。','全部重新识别')) return
    } else if (targets.some(x => x.page && (x.draft !== x.page.text || x.structureEdited)) &&
      !await ask.value('这将替换已修改的文字或结构化数据。继续吗？','重新识别')) return
    const task = new AbortController()
    current = task
    busy.value = true
    message.value = ''
    try {
      for (const [index, item] of targets.entries()) {
        if (current !== task) return
        item.state = 'running'
        item.error = ''
        progress.value = (index + 1) + ' / ' + targets.length + '　' + item.file.name
        try {
          const result = await recognize(item.file, task.signal)
          if (current !== task) return
          item.undo = undefined
          item.page = result
          item.draft = result.text
          item.structure = extractStructure(result.regions)
          item.structureEdited = false
          item.state = 'done'
          item.record = undefined
          if (active.value === item) selected.value = -1
          if (remember.value) {
            saving = true
            try { item.record = await archive(item.file, result, item.structure) }
            catch { warning.value = '历史保存失败，请检查本机存储空间。当前结果仍可导出。' }
            finally { saving = false }
            if (stopAfterSave) {
              stopAfterSave = false
              message.value = '已停止后续识别'
              break
            }
          }
        } catch (e) {
          if (current !== task) return
          item.state = 'failed'
          item.error = String(e)
        }
      }
    } finally {
      if (current === task) {
        current = undefined
        busy.value = false
        progress.value = ''
      }
    }
  }

  function cancel() {
    if (!current) return
    if (saving) { stopAfterSave = true; return }
    const task = current
    current = undefined
    task.abort()
    const running = items.value.find(x => x.state === 'running')
    if (running) running.state = running.page ? 'done' : 'pending'
    busy.value = false
    progress.value = ''
    message.value = '已取消本次识别'
  }

  function updateStructure(next: StructuredData) {
    const item = active.value
    if (!item || busy.value) return
    item.structure = next
    item.structureEdited = true
    const id = item.record
    if (remember.value && id) {
      void saveStructure(id, next).then(saved => {
        if (!saved && item.record === id) item.record = undefined
      }).catch(() => { warning.value = '结构化修订未能写入历史，请及时导出 Excel' })
    }
  }

  return { revise, undoReview, updateStructure, ask, file, preview, dimensions, page, draft, selected, busy, message, error, edited,
    structure, items, active, waiting, completed, failed, warning, progress, remember, restore, forget,
    select: (file: File) => add([file]), add, addScan, focus, remove, clear, run, cancel }
})
