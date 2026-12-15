<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ScanText, ImagePlus, Upload, FileText, Copy, Download, LoaderCircle, ScanLine, Eye, EyeOff, Image as ImageIcon, AlertCircle } from '@lucide/vue'
import { useWorkbench } from './workbench'
import { desktop, engineBackend, saveText, type Backend } from './bridge'
import { regionRange } from './document'

const doc = useWorkbench()
const picker = ref<HTMLInputElement>()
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
const status = computed(() => doc.busy ? (backend.value === 'native' ? '正在处理图片…' : '正在识别，首次运行可能需要下载模型…')
  : doc.page ? rawRows.value.length ? rawRows.value.length + ' 个区域　' + (doc.page.elapsed_ms / 1000).toFixed(2) + ' 秒' : '未检测到文字'
  : doc.file ? '图片已就绪' : '等待导入图片')

function selectInput() {
  const input = picker.value!
  if (input.files?.[0]) doc.select(input.files[0])
  input.value = ''
}
function paste(e: ClipboardEvent) {
  const file = [...(e.clipboardData?.files ?? [])].find(f => f.type.startsWith('image/'))
  if (file) { e.preventDefault(); doc.select(file) }
}
function drop(e: DragEvent) {
  dragging.value = false
  const file = e.dataTransfer?.files[0]
  if (file) doc.select(file)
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

async function copy() {
  try {
    await navigator.clipboard.writeText(doc.draft)
    doc.message = '已复制文字'
  } catch {
    editor.value?.select()
    doc.message = '请按 Ctrl+C 复制选中文字'
  }
}

async function download() {
  try {
    doc.message = ''
    if (await saveText(doc.draft, doc.file!.name)) doc.message = desktop ? '已保存 TXT' : '已发起下载'
  } catch (e) { doc.error = String(e) }
}

watch(() => doc.preview, () => { failedPreview.value = false; overlay.value = true })
watch(() => doc.draft, () => { doc.message = '' })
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
        <span class="engine" :class="{ warn: unavailable }"><i />{{ desktop ? '桌面端' : '浏览器预览' }}　{{ backend ? engineNames[backend] : unavailable ? '引擎未就绪' : '检查引擎' }}</span>
      </div>
    </header>
    <main>
      <input ref="picker" type="file" hidden accept=".png,.jpg,.jpeg,.bmp,.webp,.tif,.tiff,.gif" :disabled="doc.busy" @change="selectInput">
      <div v-if="unavailable" role="status" class="notice">
        <AlertCircle :size="17"/>{{ unavailable }}
      </div>
      <section class="workspace">
        <article class="panel source">
          <div class="bar">
            <ImageIcon/><h2>原始图片</h2>
            <button v-if="doc.page && !failedPreview" class="quiet" :aria-pressed="overlay" @click="overlay = !overlay">
              <component :is="overlay ? EyeOff : Eye" />{{ overlay ? '隐藏标注' : '显示标注' }}
            </button>
            <button v-if="doc.file" class="quiet" :disabled="doc.busy" @click="picker?.click()"><ImagePlus/>换图</button>
          </div>
          <div class="stage" :class="{ dragging }" @dragenter.prevent="dragging = true" @dragleave.self="dragging = false">
            <button v-if="!doc.file" class="drop" @click="picker?.click()">
              <span class="art"><ImagePlus :size="37" :stroke-width="1.6"/></span>
              <strong>拖入图片，或粘贴截图</strong>
              <span>PNG、JPG、BMP、WebP、TIFF、GIF　上限 60 MiB</span>
              <span class="primary"><Upload/>选择图片</span>
            </button>
            <p v-else-if="failedPreview">浏览器无法预览这张图片，仍可尝试识别。</p>
            <div v-else class="sheet">
              <img :key="doc.preview" :src="doc.preview" alt="待识别图片" @load="loaded" @error="failedPreview = true">
              <svg v-if="imageSize && overlay && doc.page" :viewBox="'0 0 ' + doc.dimensions.width + ' ' + doc.dimensions.height" class="overlay">
                <g v-for="(line, i) in rawRows" :key="i" :class="{ selected: doc.selected === i }" @click="focusRegion(i)">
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
              <div class="truncate font-medium" :title="doc.file?.name">{{ doc.file?.name ?? '单张图片识别' }}</div>
              <div class="muted">{{ doc.file ? [imageSize, (doc.file.size / 1024 / 1024).toFixed(2) + ' MiB'].filter(Boolean).join('　') : '支持 Ctrl + V 粘贴截图' }}</div>
            </div>
            <button v-if="doc.busy" class="quiet" @click="doc.cancel">
              <LoaderCircle class="motion-safe:animate-spin"/>取消识别
            </button>
            <button v-else class="primary" :disabled="!doc.file" @click="doc.run">
              <ScanLine/>{{ doc.page ? '重新识别' : '开始识别' }}
            </button>
          </div>
        </article>
        <article class="panel results">
          <div class="bar">
            <FileText/><h2>识别结果</h2>
            <button class="quiet" :disabled="!doc.draft" @click="copy"><Copy/>复制</button>
            <button class="quiet" :disabled="!doc.draft" @click="download"><Download/>保存 TXT</button>
          </div>
          <div class="status" aria-live="polite">{{ doc.message || status }}<span v-if="doc.edited">已编辑</span></div>
          <div v-if="doc.error" class="notice" role="alert">{{ doc.error }}</div>
          <div v-if="!doc.page" class="empty">
            <LoaderCircle v-if="doc.busy" class="motion-safe:animate-spin" :size="36"/><FileText v-else :size="38" :stroke-width="1.4"/>
            <p>{{ doc.busy ? '正在提取图片文字' : '识别后可在这里校对、复制和保存文字' }}</p>
          </div>
          <template v-else>
            <textarea ref="editor" v-model="doc.draft" :readonly="doc.busy" aria-label="识别全文" spellcheck="false" placeholder="未识别到文字，可重新选择图片。"/>
            <div class="caption">原始文字区域<span>置信度</span></div>
            <div ref="rows" class="rows">
              <button v-for="(line, i) in rawRows" :key="i" :aria-pressed="doc.selected === i" @click="focusRegion(i)">
                <b>{{ i + 1 }}</b><span>{{ line.text || '空行' }}</span>
                <small>{{ line.confidence == null ? '—' : (line.confidence * 100).toFixed(1) + '%' }}</small>
              </button>
            </div>
          </template>
        </article>
      </section>
    </main>
  </div>
</template>
