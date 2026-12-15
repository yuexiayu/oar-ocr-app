import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { imageExtension, type Page } from './document'
import { recognize } from './bridge'

export const useWorkbench = defineStore('workbench', () => {
  const file = shallowRef<File>()
  const preview = ref('')
  const dimensions = ref({ width: 0, height: 0 })
  const page = shallowRef<Page>()
  const draft = ref('')
  const selected = ref(-1)
  const busy = ref(false)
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
    busy.value = true
    error.value = message.value = ''
    try {
      const result = await recognize(file.value)
      page.value = result
      draft.value = result.text
      selected.value = -1
    } catch (e) { error.value = String(e) }
    finally { busy.value = false }
  }

  return { file, preview, dimensions, page, draft, selected, busy, message, error, edited, select, run }
})
