<script setup lang="ts">
import { computed, ref, shallowRef, watch, onUnmounted } from 'vue'
import { Scan, X, RotateCw, RotateCcw, Undo2, Download, WandSparkles, ScanLine } from '@lucide/vue'
import { useWorkbench } from './workbench'
import { recognize, saveScan } from './bridge'
import { clamp, defaults, directionScore, fullFrame, project, validQuad, type Point, type Settings } from './scan'
import type { Page } from './document'

interface Render { blob: Blob; matrix: number[]; width: number; height: number }
interface Info { auto: Partial<Settings>; corners: Point[] | null; width: number; height: number }

const doc = useWorkbench()
const dialog = ref<HTMLDialogElement>()
const surface = ref<HTMLElement>()
const settings = ref(defaults())
const info = shallowRef<Info>()
const mode = ref<'compare'|'crop'|'source'>('compare')
const position = ref(50)
const preview = ref('')
const before = shallowRef<Page>()
const after = shallowRef<Page>()
const final = shallowRef<Render>()
const error = ref('')
const hint = ref('')
const operation = ref('')
const busy = computed(() => !!operation.value)
const controls = [
  ['brightness','亮度',-125,125,1], ['contrast','对比度',-65,90,1],
  ['denoise','去噪',0,100,1], ['sharpen','锐化',0,100,1], ['tilt','倾斜角度',-15,15,0.25]
] as const
let worker: Worker | undefined
let sequence = 0, revision = 0
let timer: ReturnType<typeof setTimeout>
let controller: AbortController | undefined
const pending = new Map<number,{resolve:(arg:any)=>void;reject:(e:Error)=>void}>()

function request<T>(payload: object): Promise<T> {
  return new Promise((resolve,reject) => {
    const id = ++sequence
    pending.set(id,{resolve,reject})
    worker!.postMessage({id,...payload})
  })
}
function render(s: Settings, full = false) {
  return request<Render>({settings:JSON.parse(JSON.stringify(s)),final:full})
}
function release() {
  revision++
  clearTimeout(timer)
  controller?.abort()
  worker?.terminate()
  worker = undefined
  for (const job of pending.values()) job.reject(Error('已关闭扫描'))
  pending.clear()
  info.value = final.value = before.value = after.value = undefined
  if (preview.value) URL.revokeObjectURL(preview.value)
  preview.value = ''
  operation.value = ''
}
onUnmounted(release)

async function open() {
  if (!doc.file) return
  settings.value = defaults()
  position.value = 50
  mode.value = 'compare'
  error.value = hint.value = ''
  before.value = doc.page
  dialog.value!.showModal()
  const token = ++revision
  try {
    worker = new Worker(new URL('./scan.worker.ts',import.meta.url),{type:'module'})
    worker.onmessage = ({data}) => {
      const job = pending.get(data.id)
      pending.delete(data.id)
      if (data.error) job?.reject(Error(data.error))
      else job?.resolve(data)
    }
    worker.onerror = () => {
      for (const job of pending.values()) job.reject(Error('图像处理失败，请缩小图片后重试'))
      pending.clear()
    }
    const metadata = await request<Info>({file:doc.file})
    if (token !== revision) return
    info.value = metadata
    refresh()
  } catch (e) { if(token===revision) error.value = '无法加载图片，请换用 PNG 或 JPEG。' + String(e) }
}

function refresh() {
  if (!info.value) return
  const token = ++revision
  clearTimeout(timer)
  final.value = after.value = undefined
  error.value = hint.value = ''
  if (mode.value === 'source') mode.value = 'compare'
  timer = setTimeout(async () => {
    try {
      const output = await render(settings.value)
      if (token !== revision) return
      if (preview.value) URL.revokeObjectURL(preview.value)
      preview.value = URL.createObjectURL(output.blob)
    } catch(e) { if (token===revision) error.value = String(e) }
  },90)
}
watch(settings, refresh, {deep:true,flush:'sync'})

function reset() {
  settings.value = defaults()
  position.value = 50
  mode.value = 'compare'
}
function auto() {
  Object.assign(settings.value,info.value!.auto)
  mode.value = 'compare'
  position.value = 50
}
function detect() {
  mode.value = 'crop'
  if (info.value?.corners) {
    settings.value.corners = info.value.corners.map(p=>({...p}))
    hint.value = '已找到纸张，请检查四角。'
  } else hint.value = '没有找到可靠的纸张边界，请拖动四角。'
}
function move(i:number, x:number,y:number) {
  const points = settings.value.corners.slice()
  points[i] = {x:clamp(x),y:clamp(y)}
  if (validQuad(points)) settings.value.corners = points
}
function drag(i:number,e:PointerEvent) {
  if (busy.value || !(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) return
  const rect = surface.value!.getBoundingClientRect()
  move(i,(e.clientX-rect.left)/rect.width,(e.clientY-rect.top)/rect.height)
}
function nudge(i:number,e:KeyboardEvent) {
  const p = settings.value.corners[i]
  if (!e.key.startsWith('Arrow')) return
  e.preventDefault()
  const step = e.shiftKey ? .02 : .002
  move(i,p.x+step*(Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft')),
    p.y+step*(Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp')))
}
function rotate(delta:number) {
  settings.value.rotate = (settings.value.rotate+delta+360)%360
  mode.value = 'compare'
  position.value = 0
}
const quad = computed(()=>settings.value.corners.map(p=>p.x*100+','+p.y*100).join(' '))
const backMapped = computed(()=>after.value?.regions.map(r=>r.points.map(p=>{
  const v = project(final.value!.matrix,p.x,p.y)
  return v.x+','+v.y
}).join(' ')) ?? [])
function image(out:Render) {
  return new File([out.blob],doc.file!.name.replace(/\.[^.]+$/,'')+'-扫描.png',{type:'image/png'})
}


async function action(kind:'compare'|'save'|'add'|'direction') {
  if (busy.value || !doc.file || !info.value) return
  const task = controller = new AbortController()
  error.value = hint.value = ''
  operation.value = '正在生成扫描图…'
  try {
    if (kind==='direction') {
      let best = 0, rotation = settings.value.rotate
      for (const angle of [0,90,180,270]) {
        operation.value = '检测方向 ' + (angle/90+1) + ' / 4'
        const candidate = await render({...settings.value,rotate:angle})
        task.signal.throwIfAborted()
        const result = await recognize(image(candidate),task.signal)
        task.signal.throwIfAborted()
        const value = directionScore(result)
        if (value>best) { best=value; rotation=angle }
      }
      rotate(rotation-settings.value.rotate)
      hint.value = best ? '建议旋转 ' + rotation + '°，请核对方向。' : '未读到足够文字，请手动旋转。'
      return
    }
    const output = final.value ?? await render(settings.value,true)
    task.signal.throwIfAborted()
    final.value = output
    const file = image(output)
    if (kind==='save') {
      if (await saveScan(file,doc.file.name)) hint.value = '已导出扫描图'
    } else if (kind==='add') {
      await doc.addScan(file,after.value)
      dialog.value?.close()
    } else {
      operation.value = '正在对照识别…'
      const original = before.value ?? await recognize(doc.file,task.signal)
      task.signal.throwIfAborted()
      before.value = original
      const result = await recognize(file,task.signal)
      task.signal.throwIfAborted()
      after.value = result
      mode.value = 'compare'
      position.value = 0
    }
  } catch(e) { if (!task.signal.aborted) error.value = String(e) }
  finally { if (controller===task) operation.value = '' }
}
</script>

<template>
  <button v-if="doc.file" class="quiet launch" :disabled="doc.busy" @click="open"><Scan/>增强与扫描</button>
  <dialog ref="dialog" class="scan" aria-labelledby="scan-title" @close="release" @paste.stop @dragover.prevent.stop @drop.prevent.stop>
    <div class="top">
      <Scan/><h2 id="scan-title">增强与扫描</h2>
      <button class="quiet" :disabled="busy || !info" @click="reset"><Undo2/>还原</button>
      <button class="quiet" aria-label="关闭扫描" @click="dialog?.close()"><X/></button>
    </div>
    <div class="layout">
      <section>
        <div class="tabs">
          <button :aria-pressed="mode==='compare'" @click="mode='compare'">前后对比</button>
          <button :aria-pressed="mode==='crop'" @click="mode='crop'">调整四角</button>
          <button v-if="after" :aria-pressed="mode==='source'" @click="mode='source'">原图定位</button>
        </div>
        <div class="desk">
          <template v-if="info">
            <div v-if="mode==='compare'" class="compare">
              <img :src="doc.preview" alt="原图">
              <img v-if="preview" :src="preview" alt="处理后" :style="{clipPath:'inset(0 0 0 '+position+'%)'}">
              <i :style="{left:position+'%'}"></i>
              <input type="range" min="0" max="100" v-model.number="position" aria-label="原图与扫描效果对比">
            </div>
            <div v-else ref="surface" class="surface" :style="{aspectRatio:info.width+'/'+info.height,width:'min(100%, var(--height) * '+info.width/info.height+')'}">
              <img :src="doc.preview" draggable="false" alt="原始页面">
              <template v-if="mode==='crop'">
                <svg viewBox="0 0 100 100" preserveAspectRatio="none"><polygon :points="quad"/></svg>
                <button v-for="(p,i) in settings.corners" :key="i" class="handle" :aria-label="'角点 '+(i+1)" :disabled="busy"
                  :style="{left:p.x*100+'%',top:p.y*100+'%'}"
                  @pointerdown="($event.currentTarget as HTMLElement).setPointerCapture($event.pointerId)"
                  @pointermove="drag(i,$event)" @keydown="nudge(i,$event)">{{ i+1 }}</button>
              </template>
              <svg v-else :viewBox="'0 0 '+info.width+' '+info.height"><polygon v-for="(p,i) in backMapped" :key="i" :points="p"/></svg>
            </div>
          </template>
          <span v-else>{{ error ? '无法预览' : '正在读取图片…' }}</span>
        </div>
        <div v-if="mode==='compare'" class="split muted"><span>原图</span>拖动分隔线对比<span>处理后</span></div>
        <div v-else-if="mode==='crop'" class="split muted">拖动角点或按方向键微调
          <button class="quiet" :disabled="busy" @click="settings.corners=fullFrame()">恢复全图</button>
        </div>
        <div v-else class="muted">扫描图检测框已映射到原图</div>
      </section>
      <fieldset :disabled="busy || !info">
        <div class="tools">
          <button class="quiet" @click="auto"><WandSparkles/>自动增强</button>
          <button class="quiet" @click="detect"><Scan/>自动找边</button>
        </div>
        <div class="tools">
          <button class="quiet" aria-label="向左旋转" @click="rotate(-90)"><RotateCcw/></button>
          <span>{{ settings.rotate }}°</span>
          <button class="quiet" aria-label="向右旋转" @click="rotate(90)"><RotateCw/></button>
          <button class="quiet" @click="action('direction')">检测方向</button>
        </div>
        <label v-for="[key,title,min,max,step] in controls" :key="key" class="slider">
          {{ title }}<output>{{ settings[key] }}</output>
          <input type="range" v-model.number="settings[key]" :min="min" :max="max" :step="step" :aria-label="title">
        </label>
        <div class="tools">
          <label><input type="checkbox" v-model="settings.grayscale" :disabled="settings.binary"> 灰度</label>
          <label><input type="checkbox" v-model="settings.binary"> 自适应黑白</label>
        </div>
        <label v-if="settings.binary" class="slider">阈值偏移<output>{{ settings.threshold }}</output>
          <input type="range" v-model.number="settings.threshold" min="1" max="55">
        </label>
      </fieldset>
    </div>
    <div v-if="after && before" class="texts">
      <div v-for="[title,p] in ([['原图',before],['处理后',after]] as const)" :key="title">
        <b>{{ title }}</b> · {{ p.regions.length }} 个区域 · {{ p.elapsed_ms }} ms
        <pre>{{ p.text || '未检测到文字' }}</pre>
      </div>
    </div>
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <div class="bottom">
      <span class="muted" role="status">{{ operation || hint || (final ? final.width+' × '+final.height+' px' : '以副本加入列表，保留原稿') }}</span>
      <button class="quiet" :disabled="busy || !info" @click="action('save')"><Download/>保存 PNG</button>
      <button class="quiet" :disabled="busy || !info" @click="action('compare')"><ScanLine/>对照识别</button>
      <button class="primary" :disabled="busy || !info" @click="action('add')">加入列表</button>
    </div>
  </dialog>
</template>

<style scoped>
.launch { color:var(--blue); }
.scan { width:min(1080px,96vw); max-height:94dvh; margin:auto; border-radius:16px; color:inherit; padding:16px 20px; }
.scan::backdrop { background:#14264377; }
.top,.bottom,.tools,.tabs,.split { display:flex; align-items:center; gap:8px; }
.top>svg { color:var(--blue); }
.layout { display:grid; grid-template-columns:minmax(0,1fr) 248px; gap:18px; margin:12px 0; }
.tabs { gap:4px; padding-bottom:8px; }
.tabs button { padding:6px 12px; border-radius:7px; font-size:13px; }
.tabs [aria-pressed=true],.tools button { background:#edf3ff; color:var(--blue); }
.desk { --height:clamp(250px,42vh,520px); height:calc(var(--height) + 38px); padding:19px; background:#e9eef5; border-radius:10px; display:grid; place-items:center; grid-template-columns:minmax(0,1fr); }
.surface,.compare { position:relative; }
.surface img,.surface svg,.compare img,.compare input { position:absolute; inset:0; width:100%; height:100%; }
.surface polygon { fill:#3261ea20; stroke:#2157df; stroke-width:2; vector-effect:non-scaling-stroke; }
.handle { width:28px; height:28px; position:absolute; transform:translate(-50%,-50%); background:var(--blue); color:white; border:2px solid #fff; box-shadow:0 1px 5px #11254966; border-radius:50%; cursor:move; touch-action:none; font-size:12px; }
.compare { width:100%; height:var(--height); }
.compare img { object-fit:contain; background:#e9eef5; }
.compare input { opacity:0; cursor:ew-resize; }
.compare:has(input:focus-visible) { outline:2px solid var(--blue); }
.compare i { position:absolute; top:0; bottom:0; width:2px; background:var(--blue); }
.compare i:before { position:absolute; top:50%; transform:translate(-50%,-50%); content:'↔'; color:white; border-radius:50%; background:var(--blue); padding:2px 7px; }
.split,.tools { justify-content:space-between; }
.split { margin-top:7px; }
fieldset { font-size:13px; padding-left:16px; border-left:1px solid var(--line); }
.tools { margin-bottom:10px; }
.slider { display:block; margin:10px 0; }
.slider output { float:right; color:var(--blue); font-variant-numeric:tabular-nums; }
input { accent-color:var(--blue); }
.slider input { display:block; width:100%; margin:4px 0; }
.bottom { flex-wrap:wrap; padding-top:12px; border-top:1px solid var(--line); }
.bottom span { margin-right:auto; }
.texts { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:12px; font-size:13px; }
.texts>div { min-width:0; }
pre { white-space:pre-wrap; overflow-wrap:anywhere; max-height:135px; overflow:auto; font:inherit; background:#f4f7fb; padding:10px; border-radius:8px; margin-top:4px; }
@media(max-width:740px) { .layout { grid-template-columns:1fr; } fieldset { border:0; padding:0; } .scan { padding:12px; } }
</style>
