<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef } from 'vue'
import { ScanLine, X } from '@lucide/vue'
import { recognize } from './bridge'
import { useWorkbench } from './workbench'
import { changedSpan, candidateCheck, lowScores, rectangle, targetLine } from './review'
import { clamp, type Point } from './scan'

interface Trial {
  index: number
  points: Point[]
  label: string
  text: string
  score: number | null
  time: number
  note: string
  image: string
}

const doc=useWorkbench()
const dialog=ref<HTMLDialogElement>()
const visible=ref(false)
const applied=ref(0)
const board=ref<SVGSVGElement>()
const rows=computed(()=>doc.page?.regions ?? [])
const limit=ref(75)
const low=computed(()=>lowScores(rows.value,limit.value/100))
const index=ref(-1)
const manual=ref<Point[]>([])
const points=computed(()=>index.value<0 ? manual.value : rows.value[index.value]?.points ?? [])
const mode=ref('sharp')
const modes: Record<string,string>={ sharp:'增强锐化', binary:'自适应黑白', plain:'仅放大' }
const trials=shallowRef<Trial[]>([])
const current=shallowRef<Trial>()
const candidate=ref('')
const target=ref(-1)
const lines=computed(()=>doc.draft.split('\n'))
const change=computed(()=>changedSpan(lines.value[target.value] ?? '',candidate.value))
const progress=ref('')
const error=ref('')
const busy=computed(()=>!!progress.value)
const percent=(v:number|null)=>v==null?'缺分':(v*100).toFixed(1)+'%'
const coords=(ps:Point[])=>ps.map(p=>p.x+','+p.y).join(' ')
let start:Point|undefined
let worker:Worker|undefined
let task:AbortController|undefined
let snapshot=''
function select(n:number) {
  index.value=n
  current.value=undefined
  error.value=''
  target.value=n<0 ? -2 : targetLine(rows.value,n,doc.draft)
}
function choose(trial:Trial) {
  select(trial.index)
  if (trial.index<0) manual.value=trial.points
  current.value=trial
  candidate.value=trial.text
}
function open() {
  visible.value=true
  applied.value=0
  snapshot=doc.draft
  manual.value=[]
  select(doc.selected>=0 ? doc.selected : low.value[0] ?? (rows.value.length?0:-1))
  dialog.value!.showModal()
}
function stop() {
  task?.abort()
  worker?.terminate()
  worker=undefined
  progress.value=''
}
function close() {
  stop()
  visible.value=false
  start=undefined
  snapshot=''
  for(const t of trials.value) URL.revokeObjectURL(t.image)
  trials.value=[]
  current.value=undefined
  candidate.value=''
}
onUnmounted(close)
function pixel(e:PointerEvent) {
  const rect=board.value!.getBoundingClientRect()
  return {x:clamp((e.clientX-rect.left)/rect.width)*doc.dimensions.width,
    y:clamp((e.clientY-rect.top)/rect.height)*doc.dimensions.height}
}
function down(e:PointerEvent) {
  if (busy.value || e.button!==0) return
  start=pixel(e)
  board.value!.setPointerCapture(e.pointerId)
}
function draw(e:PointerEvent, end=false) {
  if(!start || !board.value?.hasPointerCapture(e.pointerId)) return
  const p=pixel(e)
  if (Math.abs(p.x-start.x)>=4 && Math.abs(p.y-start.y)>=4) {
    select(-1)
    manual.value=rectangle(start,p)
  } else if(end) {
    const n=rows.value.findIndex(r=>r.points.length>=3 &&
      Math.min(...r.points.map(t=>t.x))<=p.x && Math.max(...r.points.map(t=>t.x))>=p.x &&
      Math.min(...r.points.map(t=>t.y))<=p.y && Math.max(...r.points.map(t=>t.y))>=p.y)
    if(n>=0) select(n)
  }
  if(end) start=undefined
}

function crop(signal:AbortSignal) {
  return new Promise<Blob>((resolve,reject)=>{
    worker ??= new Worker(new URL('./retry.worker.ts',import.meta.url),{type:'module'})
    const abort=()=>reject(Error('已取消'))
    signal.addEventListener('abort',abort,{once:true})
    worker.onmessage=({data})=>{
      signal.removeEventListener('abort',abort)
      if(data.error) reject(Error(data.error))
      else resolve(data.blob)
    }
    worker.onerror=()=>{ signal.removeEventListener('abort',abort); reject(Error('局部处理失败')) }
    worker.postMessage({file:doc.file,points:points.value.map(({x,y})=>({x,y})),mode:mode.value})
  })
}
async function retry(indices:number[]) {
  if(busy.value || !indices.length) return
  const controller=task=new AbortController()
  const {signal}=controller
  for(const [i,n] of indices.entries()) {
    if(signal.aborted) return
    select(n)
    progress.value='正在重识别 '+(i+1)+' / '+indices.length
    const started=performance.now()
    try {
      const blob=await crop(signal)
      signal.throwIfAborted()
      const result=await recognize(new File([blob],'区域.png',{type:'image/png'}),signal)
      signal.throwIfAborted()
      const score=result.regions.length===1 ? result.regions[0].confidence : null
      const trial:Trial={ index:n,points:points.value,label:(n<0?'手动框选':'区域 '+(n+1))+' · '+modes[mode.value],
        image:URL.createObjectURL(blob),text:result.text,score,time:Math.round(performance.now()-started),
        note:candidateCheck(rows.value[n],result.text,score,result.regions.length) }
      trials.value=[...trials.value,trial]
      choose(trial)
    } catch(e) {
      if(signal.aborted) return
      error.value=String(e)
      break
    }
  }
  if(controller===task) progress.value=''
}
function apply() {
  if(!current.value || !candidate.value.trim() || target.value===-1 || busy.value) return
  const next=[...lines.value]
  if(target.value===-2) {
    if (!snapshot) next.length=0
    next.push(candidate.value)
  } else next[target.value]=candidate.value
  const updated=next.join('\n')
  if(!doc.revise(snapshot,updated)) { error.value='内容没有变化，或原稿已经更新'; return }
  snapshot=updated
  applied.value++
  if (trials.value.length===1) { dialog.value?.close(); return }
  const i=trials.value.indexOf(current.value)
  choose(trials.value[(i+1)%trials.value.length])
}
</script>

<template>
  <button class="quiet retry-open" :disabled="doc.busy || !doc.dimensions.width" @click="open">
    <ScanLine/>局部重识别{{ low.length ? ' · '+low.length : '' }}
  </button>
  <dialog class="retry" ref="dialog" aria-labelledby="retry-title" @close="close" @paste.stop @drop.prevent.stop @dragover.prevent.stop>
    <template v-if="visible">
    <header><h2 id="retry-title">局部二次识别</h2><button class="quiet" aria-label="关闭重识别" @click="dialog?.close()"><X/></button></header>
    <div class="grid-review">
      <section>
        <div class="tools">
          <label>待复核阈值 <select v-model.number="limit" :disabled="busy" aria-label="待复核阈值">
            <option v-for="v in [60,75,85,90,95,100]" :key="v" :value="v">{{ v }}%</option>
          </select></label>
          <button class="quiet" :disabled="busy || !low.length" @click="retry(low.slice(0,5))">重试低分项（{{ Math.min(5,low.length) }}）</button>
        </div>
        <div class="canvas">
          <div :style="{aspectRatio:doc.dimensions.width+'/'+doc.dimensions.height,width:'min(100%, 42vh * '+doc.dimensions.width/doc.dimensions.height+')'}">
            <img :src="doc.preview" alt="原图框选" draggable="false">
            <svg ref="board" :viewBox="'0 0 '+doc.dimensions.width+' '+doc.dimensions.height"
              @pointerdown="down" @pointermove="draw($event)" @pointerup="draw($event,true)" @pointercancel="start=undefined">
              <polygon v-for="(r,i) in rows" :key="i" :points="coords(r.points)" :class="{low:low.includes(i)}"/>
              <polygon v-if="points.length" class="chosen" :points="coords(points)"/>
            </svg>
          </div>
        </div>
        <p>点击文字框选行，或在图上拖出矩形补识别。橙色为低分区域。</p>
        <select aria-label="原始区域" :disabled="busy" :value="index" @change="select(Number(($event.target as HTMLSelectElement).value))">
          <option :value="-1">手动框选</option>
          <option v-for="(r,i) in rows" :key="i" :value="i">{{ i+1 }} · {{ percent(r.confidence) }}　{{ r.text }}</option>
        </select>
      </section>
      <section>
        <div class="tools">
          <select aria-label="增强方式" v-model="mode" :disabled="busy">
            <option v-for="(label,id) in modes" :key="id" :value="id">{{ label }}</option>
          </select>
          <button v-if="busy" class="quiet" @click="stop">取消重试</button>
          <button v-else class="primary" :disabled="points.length<3" @click="retry([index])">重识别此框</button>
        </div>
        <div class="crop"><img v-if="current" :src="current.image" alt="实际识别区域"><span v-else>{{ progress || '重识别后显示局部处理图' }}</span></div>
        <label v-if="trials.length">本次重试记录 · {{ trials.length }}
          <select aria-label="重试记录" :disabled="busy" :value="trials.indexOf(current!)" @change="choose(trials[Number(($event.target as HTMLSelectElement).value)])">
            <option :value="-1" disabled>选择历史候选</option>
            <option v-for="(t,i) in trials" :key="i" :value="i">{{ i+1 }} · {{ t.label }} · {{ percent(t.score) }}</option>
          </select>
        </label>
        <p>原始文字　{{ index<0 ? '手动补框' : percent(rows[index]?.confidence) }}</p>
        <div class="original">{{ rows[index]?.text || '无对应原文' }}</div>
        <label>校对稿目标行
          <select v-model.number="target" :disabled="busy" aria-label="校对稿目标行">
            <option disabled :value="-1">原稿已改动，请选择目标行</option>
            <option :value="-2">追加到文末</option>
            <option v-for="(line,i) in lines" :key="i" :value="i">{{ i+1 }}　{{ line || '空行' }}</option>
          </select>
        </label>
        <div v-if="target>=0" class="original">{{ lines[target] }}</div>
        <template v-if="current">
          <p>候选文字　{{ percent(current.score) }} · {{ current.time }} ms
            <span v-if="current.score!=null && rows[index]?.confidence!=null"> · 分差 {{ ((current.score-rows[index].confidence!)*100).toFixed(1) }} 个百分点</span>
          </p>
          <textarea v-model="candidate" aria-label="候选文字" :readonly="busy"/>
          <div class="diff" v-if="target>=0 && (change.removed || change.added)">
            <del>{{ change.removed || '（新增）' }}</del> → <ins>{{ change.added || '（删除）' }}</ins>
          </div>
          <p>{{ candidate===current.text ? current.note : '候选已编辑，分数仅对应识别时的文字' }}</p>
        </template>
        <p v-if="error" class="notice" role="alert">{{ error }}</p>
      </section>
    </div>
    <footer><span>{{ progress || (applied ? '已应用 '+applied+' 次修订，可继续选择候选' : '仅修改校对稿，原始文字与坐标保持不变') }}</span>
      <button class="quiet" @click="dialog?.close()">{{ applied ? '完成' : '保留原稿' }}</button>
      <button class="primary" :disabled="busy || !current || target===-1 || !candidate.trim() || lines[target]===candidate" @click="apply">{{ target===-2?'追加候选':'替换所选行' }}</button>
    </footer>
    </template>
  </dialog>
</template>

<style scoped>
.retry-open { color:var(--blue); }
.retry { margin:auto; width:min(1050px,96vw); max-height:94dvh; border-radius:16px; padding:18px 22px; color:#17253c; font-size:14px; }
.retry::backdrop { background:#14264377; }
header,footer,.tools { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; padding-bottom:10px; }
footer { padding:12px 0 0; border-top:1px solid var(--line); }
footer span { margin-right:auto; }
.grid-review { display:grid; grid-template-columns:1.25fr 1fr; gap:20px; padding:14px 0; }
section { min-width:0; }
.canvas,.crop { background:#edf2f8; display:grid; place-items:center; border-radius:9px; grid-template-columns:minmax(0,1fr); padding:10px; overflow:hidden; }
.canvas>div { position:relative; }
.canvas img,.canvas svg { position:absolute; width:100%; height:100%; inset:0; }
.diff { overflow-wrap:anywhere; max-height:60px; overflow:auto; }
.diff del { color:#9c271e; background:#fff1ec; }
.diff ins { color:#12694c; background:#e5f8ed; }
.canvas svg { touch-action:none; cursor:crosshair; }
polygon { fill:#3162ec09; stroke:#386bca; stroke-width:1; vector-effect:non-scaling-stroke; }
polygon.low { fill:#db820d25; stroke:#bc620c; }
polygon.chosen { fill:#235ae72b; stroke:#1545dc; stroke-width:3; }
.crop { height:84px; color:var(--muted); }
.crop img { max-height:64px; width:100%; object-fit:contain; }
p,footer span { font-size:13px; color:var(--muted); margin:6px 0; }
select { background:white; border:1px solid var(--line); border-radius:7px; min-width:0; max-width:100%; padding:6px; }
section>select,section>label select { display:block; width:100%; margin-top:4px; }
section>label { display:block; font-size:13px; margin-top:8px; }
.original { background:#f5f7fb; border-radius:6px; padding:6px 10px; overflow-wrap:anywhere; max-height:75px; overflow:auto; }
textarea { display:block; width:100%; min-height:56px; height:68px; margin:0; padding:6px; }
@media(max-width:740px) { .grid-review { grid-template-columns:1fr; } }
</style>
