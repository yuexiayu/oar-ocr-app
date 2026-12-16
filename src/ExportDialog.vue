<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Download, FileText, FileSpreadsheet, FileType, File, LoaderCircle, X } from '@lucide/vue'
import { desktop, saveDocument, type Format } from './bridge'
import { useWorkbench } from './workbench'

const doc = useWorkbench()
const dialog = ref<HTMLDialogElement>()
const selected = ref<Format>('docx')
const original = ref(false)
const busy = ref(false)
const error = ref('')
const printText = ref('')
const formats = [
  { id: 'docx', name: 'Word 文档', hint: '可编辑的段落，保留空行和制表符', icon: FileText },
  { id: 'xlsx', name: 'Excel 工作簿', hint: '包含修订后的表格与字段，可附带原始识别区域', icon: FileSpreadsheet },
  { id: 'pdf', name: 'PDF 文档', hint: desktop ? 'A4 自动分页，正文可搜索、可打印' : '在打印窗口选择“另存为 PDF”', icon: FileType },
  { id: 'txt', name: '纯文本', hint: 'UTF-8 编码，保留原有换行', icon: File }
] as const
const isExcel = computed(() => selected.value === 'xlsx')

function open() {
  error.value = ''
  original.value = false
  dialog.value?.showModal()
}

async function submit() {
  if (busy.value || !doc.file || !doc.draft) return
  const { draft, file, page } = doc
  const format = selected.value
  busy.value = true
  error.value = doc.message = ''
  try {
    if (format === 'pdf') {
      printText.value = draft
      await nextTick()
    }
    const message = await saveDocument(format, draft, file.name,
      isExcel.value && original.value ? page?.regions : undefined,
      undefined,
      isExcel.value ? doc.structure : undefined)
    if (message) {
      if (file === doc.file && draft === doc.draft) doc.message = message
      dialog.value?.close()
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    printText.value = ''
    busy.value = false
  }
}
</script>

<template>
  <button class="quiet" :disabled="!doc.draft || doc.busy || busy" aria-haspopup="dialog" @click="open">
    <Download/>导出
  </button>
  <dialog ref="dialog" class="export-dialog" aria-labelledby="export-title" @cancel="busy && $event.preventDefault()"
    @paste.stop @drop.prevent.stop @dragover.prevent.stop>
    <form @submit.prevent="submit">
      <div class="export-head">
        <h2 id="export-title">导出校对稿</h2>
        <button class="quiet" type="button" aria-label="关闭" :disabled="busy" @click="dialog?.close()"><X/></button>
      </div>
      <p class="muted export-source">{{ doc.file?.name }}　·　{{ doc.draft.split('\n').length }} 行</p>
      <fieldset :disabled="busy" aria-label="文件格式">
        <label v-for="item in formats" :key="item.id" :class="['format', item.id]">
          <component :is="item.icon" aria-hidden="true"/>
          <span><strong>{{ item.name }}</strong><small>{{ item.id.toUpperCase() }}</small>
            <span class="muted">{{ item.hint }}</span></span>
          <input v-model="selected" name="format" type="radio" :value="item.id">
        </label>
        <label v-if="isExcel && doc.page?.regions.length" class="include-raw">
          <input v-model="original" type="checkbox">附带原始识别文字、置信度和坐标
        </label>
      </fieldset>
      <p v-if="error" class="notice" role="alert">{{ error }}</p>
      <div class="export-actions">
        <button class="quiet" type="button" :disabled="busy" @click="dialog?.close()">取消</button>
        <button class="primary" :disabled="busy || !doc.draft" type="submit">
          <LoaderCircle v-if="busy" class="spin"/><Download v-else/>
          {{ busy ? '正在导出…' : '导出 ' + selected.toUpperCase() }}
        </button>
      </div>
    </form>
  </dialog>
  <Teleport to="body"><div v-if="printText" class="print-draft">{{ printText }}</div></Teleport>
</template>

<style scoped>
.export-dialog { margin: auto; width: min(446px, 94vw); max-height: 94dvh; border-radius: 16px; color: inherit; box-shadow: 0 18px 65px #0d245033; }
.export-dialog::backdrop { background: #16263d66; }
form { padding: 20px 24px 22px; }
.export-head,.format,.include-raw,.export-actions { display:flex; align-items:center; gap:12px; }
.export-head h2 { font-size: 18px; }
.export-source { overflow-wrap: anywhere; margin: 2px 0 16px; }
fieldset { display:grid; gap: 8px; min-width:0; }
.format { padding: 11px 13px; border: 1px solid var(--line); border-radius: 10px; cursor:pointer; }
.format:hover { background: #f7f9fe; }
.format:has(:checked) { border-color: var(--blue); background:#f2f6ff; }
.format>svg { width: 23px; color: var(--blue); flex:none; }
.xlsx>svg { color: #148167; }
.pdf>svg { color: #c44339; }
.txt>svg { color: var(--muted); }
.format>span { flex:1; }
.format small { color: var(--muted); font-size:11px; margin-left: 8px; }
.format .muted { display:block; font-size:12px; }
input { width:16px; height:16px; accent-color: var(--blue); flex:none; }
.include-raw { font-size:13px; gap:7px; cursor:pointer; padding-top:4px; }
.export-dialog .notice { margin: 10px 0 0; }
.export-actions { justify-content:flex-end; margin-top:20px; }
@media(prefers-reduced-motion: no-preference) {
  .spin { animation: spin 1s linear infinite; }
  @keyframes spin { to { transform:rotate(360deg); } }
}
@media(max-width: 450px) {
  form { padding:16px; }
  .format { padding:9px; gap:8px; }
}
</style>
