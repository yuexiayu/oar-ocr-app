import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { imageExtension, type Page } from './document.ts'
import { recognize } from './bridge.ts'

export const useWorkbench = defineStore('workbench', () => {
  const file = shallowRef<File>()
  const preview = ref('')
  const dimensions = ref({ width: 0, height: 0 })
  const page = shallowRef<Page>()
  const draft = ref('')
  const selected = ref(-1)
  const busy = ref(false)
  let current: AbortController | undefined
  const message = ref('')
  const error = ref('')
  const edited = computed(() => page.value !== undefined && page.value.text !== draft.value)
  const canReplace = () => !edited.value || window.confirm('这将替换已修改的文字。继续吗？')

  function select(next: File) {
    if (busy.value) return
    try {
      imageExtension(next)
      if (!canReplace()) return
      if (preview.value) URL.revokeObjectURL(preview.value)
      preview.value = URL.createObjectURL(next)
      file.value = next
      dimensions.value = { width: 0, height: 0 }
      page.value = undefined
      draft.value = ''
      selected.value = -1
      message.value = error.value = ''
    } catch (e) { error.value = String(e) }
  }

  async function run() {
    if (busy.value || !file.value || !canReplace()) return
    const task = new AbortController()
    current = task
    busy.value = true
    error.value = message.value = ''
    try {
      const result = await recognize(file.value, task.signal)
      if (task !== current) return
      page.value = result
      draft.value = result.text
      selected.value = -1
    } catch (e) {
      if (task === current) error.value = String(e)
    } finally {
      if (task === current) {
        current = undefined
        busy.value = false
      }
    }
  }

  function cancel() {
    if (!current) return
    const task = current
    current = undefined
    task.abort()
    busy.value = false
    message.value = '已取消本次识别'
  }

  return { file, preview, dimensions, page, draft, selected, busy, message, error, edited, select, run, cancel }
})
