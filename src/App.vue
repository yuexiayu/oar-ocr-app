<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ScanText, ImagePlus, Upload, FileText, Copy, LoaderCircle, ScanLine, Eye, EyeOff, Image as ImageIcon, AlertCircle, X, List, Download } from '@lucide/vue'
import HistoryDialog from './HistoryDialog.vue'
import ExportDialog from './ExportDialog.vue'
import StructuredDialog from './StructuredDialog.vue'
import ScanDialog from './ScanDialog.vue'
import StructureDialog from './StructureDialog.vue'
import RetryDialog from './RetryDialog.vue'
import AiDialog from './AiDialog.vue'
import { useWorkbench } from './workbench'
import { desktop, engineBackend, saveDocument, type Backend } from './bridge'
import { regionRange } from './document'

const doc = useWorkbench()
const picker = ref<HTMLInputElement>()
const assistant = ref<InstanceType<typeof AiDialog>>()
const editor = ref<HTMLTextAreaElement>()
const rows = ref<HTMLElement>()
const backend = ref<Backend>()
const unavailable = ref('')
const engineNames = { native: '本地模型', cli: '命令行模式', web: '本地服务' }
const dragging = ref(false)
const overlay = ref(true)
const failedPreview = ref(false)
const imageSize = computed(() => doc.dimensions.width
  ? doc.dimensions.width + ' × ' + doc.dimensions.height + ' px' : '')
const rawRows = computed(() => doc.page?.regions ?? [])
const expanded = ref(true)
const states = { pending: '待识别', running: '识别中', done: '已完成', failed: '失败' }
const running = computed(() => doc.active?.state === 'running')
const status = computed(() => running.value ? (backend.value === 'native' ? '正在处理图片…' : '正在识别，首次运行可能需要下载模型…')
  : doc.page ? rawRows.value.length ? rawRows.value.length + ' 个区域　' + (doc.page.elapsed_ms / 1000).toFixed(2) + ' 秒' : '未检测到文字'
  : doc.file ? '图片已就绪' : '等待导入图片')

function selectInput() {
  const input = picker.value!
  if (input.files?.length) doc.add([...input.files])
  input.value = ''
}
function paste(e: ClipboardEvent) {
  const files = [...(e.clipboardData?.files ?? [])].filter(f => f.type.startsWith('image/'))
  if (files.length && !document.querySelector('dialog[open]')) { e.preventDefault(); doc.add(files) }
}
function drop(e: DragEvent) {
  dragging.value = false
  if (e.dataTransfer?.files.length) doc.add([...e.dataTransfer.files])
}
function loaded(e: Event) {
  const image = e.target as HTMLImageElement
  doc.dimensions = { width: image.naturalWidth, height: image.naturalHeight }
}
function focusRegion(i: number) {
  doc.selected = i
  const range = regionRange(rawRows.value, i, doc.draft)
  if (range && editor.value) {
    editor.value.focus({ preventScroll: true })
    editor.value.setSelectionRange(...range)
  }
  rows.value?.children[i]?.scrollIntoView({ block: 'nearest' })
}

function highlightRegion(i: number) {
  doc.selected = i
  rows.value?.children[i]?.scrollIntoView({ block: 'nearest' })
}

async function combined() {
  const content = doc.completed.map((item, i) => (i + 1) + '. ' + item.file.name + '\n' + item.draft).join('\n\n')
  try { doc.message = await saveDocument('txt', content, '批量.png') }
  catch (e) { doc.warning = String(e) }
}

const hasSelection = ref(false)
function selectionChanged() {
  const el = editor.value
  hasSelection.value = !!el && el.selectionStart !== el.selectionEnd
}
async function copy() {
  const el = editor.value
  const selected = el?.value.slice(el.selectionStart, el.selectionEnd)
  const item = doc.active
  try {
    await navigator.clipboard.writeText(selected || doc.draft)
    if (item === doc.active) doc.message = selected ? '已复制选区' : '已复制全文'
  } catch {
    if (item !== doc.active) return
    if (selected) el?.focus()
    else el?.select()
    doc.message = '请按 Ctrl+C 复制选中文字'
  }
}

watch(() => doc.preview, () => { failedPreview.value = false; overlay.value = true })
watch([() => doc.active, () => doc.draft], () => { doc.message = ''; selectionChanged() }, { flush: 'post' })
onMounted(async () => {
  window.addEventListener('paste', paste)
  try {
    backend.value = await engineBackend()
  } catch (e) {
    unavailable.value = desktop ? String(e) : '请在本机 8765 端口启动 Web 版服务，或使用桌面客户端。'
  }
})
onUnmounted(() => {
  window.removeEventListener('paste', paste)
  doc.cancel()
  if (doc.preview) URL.revokeObjectURL(doc.preview)
})
</script>

<template>
  <div class="workbench" @dragover.prevent @drop.prevent="drop">
    <header>
      <div class="topline">
        <div class="brand"><ScanText :size="25" /></div>
        <h1>智能图像文字检测与识别系统</h1>
        <HistoryDialog v-if="desktop"/>
        <span class="engine" :class="{ warn: unavailable }"><i />{{ desktop ? '桌面端' : '浏览器预览' }}　{{ backend ? engineNames[backend] : unavailable ? '引擎未就绪' : '检查引擎' }}</span>
      </div>
    </header>
    <main>
      <input ref="picker" type="file" multiple hidden accept=".png,.jpg,.jpeg,.bmp,.webp,.tif,.tiff,.gif" :disabled="doc.busy" @change="selectInput">
      <div v-if="unavailable" role="status" class="notice">
        <AlertCircle :size="17"/>{{ unavailable }}
      </div>
      <div v-if="doc.warning" role="alert" class="notice">{{ doc.warning }}<button class="quiet" aria-label="关闭提示" @click="doc.warning = ''"><X/></button></div>
      <section class="workspace">
        <article class="panel source">
          <div class="bar">
            <ImageIcon/><h2>原始图片</h2>
            <ScanDialog v-if="desktop"/>
            <button v-if="doc.page && !failedPreview" class="quiet" :aria-pressed="overlay" @click="overlay = !overlay">
              <component :is="overlay ? EyeOff : Eye" />{{ overlay ? '隐藏标注' : '显示标注' }}
            </button>
            <button v-if="doc.file" class="quiet" :disabled="doc.busy" @click="picker?.click()"><ImagePlus/>添加图片</button>
          </div>
          <div v-if="doc.items.length" class="batch">
            <div class="batch-head">
              <button class="quiet" :aria-expanded="expanded" @click="expanded = !expanded"><List/>图片列表 · {{ doc.items.length }}</button>
              <span class="muted">完成 {{ doc.completed.length }}<template v-if="doc.failed"> · 失败 {{ doc.failed }}</template></span>
              <button v-if="doc.completed.length > 1" class="quiet" :disabled="doc.busy" @click="combined"><Download/>合并 TXT</button>
              <button class="quiet" :disabled="doc.busy" @click="doc.clear">清空列表</button>
            </div>
            <div v-show="expanded" class="queue">
              <div v-for="(item, i) in doc.items" :key="item.id" :class="['entry',item.state,{current:doc.active === item}]">
                <button class="choose" :aria-pressed="doc.active === item" @click="doc.focus(item)" :title="item.error || item.file.name">
                  <small>{{ i+1 }}</small><span class="truncate">{{ item.file.name }}</span><small>{{ states[item.state] }}</small>
                </button>
                <button class="quiet" :disabled="doc.busy" :aria-label="'移除 ' + item.file.name" @click="doc.remove(item)"><X/></button>
              </div>
            </div>
          </div>
          <div class="stage" :class="{ dragging }" @dragenter.prevent="dragging = true" @dragleave.self="dragging = false">
            <button v-if="!doc.file" class="drop" @click="picker?.click()">
              <span class="art"><ImagePlus :size="37" :stroke-width="1.6"/></span>
              <strong>拖入一张或多张图片，或粘贴截图</strong>
              <span>PNG、JPG、BMP、WebP、TIFF、GIF　上限 60 MiB</span>
              <span class="primary"><Upload/>批量选择图片</span>
              <small v-if="desktop">{{ doc.remember ? '自动保存最近 50 条原图和文字，可在历史记录中关闭' : '已关闭本机历史保存' }}</small>
            </button>
            <p v-else-if="failedPreview">浏览器无法预览这张图片，仍可尝试识别。</p>
            <div v-else class="sheet">
              <img :key="doc.preview" :src="doc.preview" alt="待识别图片" @load="loaded" @error="failedPreview = true">
              <svg v-if="imageSize && overlay && doc.page" :viewBox="'0 0 ' + doc.dimensions.width + ' ' + doc.dimensions.height" class="overlay">
                <g v-for="(line, i) in rawRows" :key="i" :class="{ selected: doc.selected === i, low: line.confidence!=null && line.confidence<0.75 }" @click="focusRegion(i)">
                  <template v-if="line.points.length >= 3">
                    <polygon :points="line.points.map(p => p.x + ',' + p.y).join(' ')" vector-effect="non-scaling-stroke"/>
                    <text :x="line.points[0].x" :y="Math.max(doc.dimensions.width / 45, line.points[0].y - 3)" :font-size="doc.dimensions.width / 45">{{ i + 1 }}</text>
                  </template>
                </g>
              </svg>
            </div>
          </div>
          <div class="footer">
            <div class="min-w-0 flex-1">
              <div v-if="doc.busy" class="truncate" role="status">{{ doc.progress }}</div>
              <template v-else>
              <div class="truncate font-medium" :title="doc.file?.name">{{ doc.file?.name ?? '单张图片识别' }}</div>
              <div class="muted">{{ doc.file ? [imageSize, (doc.file.size / 1024 / 1024).toFixed(2) + ' MiB'].filter(Boolean).join('　') : '支持 Ctrl + V 粘贴截图' }}</div>
              </template>
            </div>
            <button v-if="!doc.busy && doc.items.length > 1" class="quiet" @click="doc.run(true)">仅此图</button>
            <button v-if="doc.busy" class="quiet" @click="doc.cancel">
              <LoaderCircle class="motion-safe:animate-spin"/>取消识别
            </button>
            <button v-else class="primary" :disabled="!doc.file" @click="doc.run()">
              <ScanLine/>{{ doc.items.length > 1 ? doc.failed && doc.failed === doc.waiting.length ? '重试失败项' : doc.waiting.length ? '批量识别 ' + doc.waiting.length : '全部重新识别' : doc.page ? '重新识别' : '开始识别' }}
            </button>
          </div>
        </article>
        <article class="panel results">
          <div class="bar">
            <FileText/><h2>识别结果</h2>
            <button class="quiet" :disabled="!doc.draft" @click="copy"><Copy/>{{ hasSelection ? '复制选区' : '复制全文' }}</button>
            <StructuredDialog v-if="doc.page" :structure="doc.structure" :regions="doc.page.regions" :busy="doc.busy"
              @update="doc.updateStructure" @select-region="highlightRegion"/>
            <ExportDialog/>
          </div>
          <div class="status"><div aria-live="polite">{{ doc.message || status }} <span v-if="doc.edited">已编辑</span></div>
            <AiDialog ref="assistant" v-if="desktop" :editor="editor"/>
          </div>
          <div v-if="doc.error" class="notice" role="alert">{{ doc.error }}</div>
          <div v-if="!doc.page" class="empty">
            <LoaderCircle v-if="running" class="motion-safe:animate-spin" :size="36"/><FileText v-else :size="38" :stroke-width="1.4"/>
            <p>{{ running ? '正在提取图片文字' : '识别后可在这里校对、复制和保存文字' }}</p>
          </div>
          <template v-else>
            <textarea ref="editor" @selectionchange="selectionChanged" @select="selectionChanged" v-model="doc.draft" :readonly="doc.busy" aria-label="识别全文" spellcheck="false" placeholder="未识别到文字，可重新选择图片。"/>
            <div class="review-tools" v-if="desktop">
              <button class="quiet" :disabled="doc.busy || !doc.draft" @click="assistant?.openReview()">智能纠错</button>
              <RetryDialog/>
              <StructureDialog/>
              <button class="quiet" v-if="doc.active?.undo!==undefined" :disabled="doc.busy" @click="doc.undoReview">撤销修订</button>
            </div>
            <div class="caption">原始文字区域<span>置信度</span></div>
            <div ref="rows" class="rows">
              <button v-for="(line, i) in rawRows" :key="i" :aria-pressed="doc.selected === i" @click="focusRegion(i)">
                <b>{{ i + 1 }}</b><span>{{ line.text || '空行' }}</span>
                <small :class="{uncertain:line.confidence!=null && line.confidence<0.75}">{{ line.confidence!=null && line.confidence<0.75 ? '待复核 ' : '' }}{{ line.confidence == null ? '—' : (line.confidence * 100).toFixed(1) + '%' }}</small>
              </button>
            </div>
          </template>
        </article>
      </section>
    </main>
  </div>
</template>
