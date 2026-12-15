<script setup lang="ts">
import { computed, ref } from 'vue'
import { X } from '@lucide/vue'
import { saveDocument } from './bridge'
import { confirmAction } from './confirm'
import { useWorkbench } from './workbench'
import { empty, fields, layout, merge, split, type Grid } from './structure'

const doc = useWorkbench()
const dialog = ref<HTMLDialogElement>()
const grid = ref<Grid>([])
const mode = ref<'table'|'receipt'|'card'>('table')
const tolerance = ref(.52)
const r = ref(0), c = ref(0)
const busy = ref(false), dirty = ref(false), note = ref('')
const current = computed(() => grid.value[r.value]?.[c.value])
const source = computed(() => (current.value?.ids ?? []).map(id => doc.page!.regions[id]))
const maxCells = 12000
const columns = computed(() => grid.value[0]?.length ?? 0)
const merged = computed(() => grid.value.some(row => row.some(x => x.span > 1)))
const hasContent = computed(() => grid.value.some(row => row.some((cell,i) =>
  (mode.value === 'table' || i === 1) && cell.value.trim())))
const text = computed(() => grid.value.map(row => row.map(x => x.value).join('\t')).join('\n'))
let previous = ''
function select(i:number, j:number) { r.value=i; c.value=j }
function change() { dirty.value = true; note.value = '' }
async function reset(next: typeof mode.value, gap = tolerance.value) {
  if (dirty.value && !await confirmAction('重新提取会丢弃表格中的手动修改。','重新提取')) return
  const regions = doc.page!.regions
  dirty.value = false
  mode.value = next
  tolerance.value = gap
  select(0,0)
  note.value = ''
  try {
    if (next === 'table') {
      const result = layout(regions, gap)
      grid.value = result.grid
      if (result.fallback || columns.value === 1) note.value = '列位置不明确，已按单列保留。可手动加列。'
      else if (merged.value) note.value = '检测到疑似跨列文字，请核对合并范围。'
    } else {
      grid.value = fields(regions,next)
      select(0,1)
    }
  } catch(e) { grid.value=[]; note.value=String(e) }
}
function open() {
  previous = doc.draft
  dirty.value = false
  void reset('table', .52)
  dialog.value?.showModal()
}
async function close() {
  if (!busy.value && (!dirty.value || await confirmAction('关闭后将丢弃未保存的表格修改。','放弃修改'))) dialog.value?.close()
}
function move(step:number) {
  for (const row of grid.value) {
    const [item] = row.splice(c.value,1)
    row.splice(c.value+step,0,item)
  }
  c.value+=step
  change()
}
function insert(column:boolean) {
  if (column) {
    for (const row of grid.value) row.splice(c.value+1,0,empty())
    c.value++
  } else {
    grid.value.splice(r.value+1,0,Array.from({length:columns.value},empty))
    select(r.value+1,0)
  }
  change()
}
async function remove(column:boolean) {
  if (!await confirmAction('删除选中的整'+(column?'列':'行')+'及其内容？','删除')) return
  if (column) for (const row of grid.value) row.splice(c.value,1)
  else grid.value.splice(r.value,1)
  select(0,0)
  change()
}
async function apply() {
  const result = text.value
  if (!await confirmAction('将以制表符分列，替换当前校对稿。可撤销最近一次修订。','替换校对稿')) return
  if (doc.revise(previous,result)) dialog.value?.close()
  else note.value='校对稿已变化，请重新打开。'
}
async function save() {
  busy.value=true
  note.value=''
  try {
    const rows = grid.value.map(row => row.map(({value,span}) => ({value,span})))
    const message = await saveDocument('xlsx',text.value,doc.file!.name,undefined,rows)
    if (message) { note.value=message; dirty.value=false }
  } catch(e) { note.value=String(e) }
  finally { busy.value=false }
}
</script>
<template>
  <button class="quiet" :disabled="doc.busy || !doc.page?.regions.length" @click="open">表格与字段</button>
  <dialog ref="dialog" aria-label="表格与字段" @cancel.prevent="close" @paste.stop @drop.prevent.stop @dragover.prevent.stop>
    <div class="line">
      <h2>表格与字段</h2>
      <button class="quiet" aria-label="关闭" :disabled="busy" @click="close"><X/></button>
    </div>
    <fieldset :disabled="busy">
      <div class="line">
        <button v-for="k in (['table','receipt','card'] as const)" :key="k" class="quiet"
          :aria-pressed="mode===k" @click="mode!==k && reset(k)">{{ {table:'表格',receipt:'票据',card:'名片'}[k] }}</button>
        <label v-if="mode==='table'">行对齐
          <select :value="tolerance" @change="reset('table',Number(($event.target as HTMLSelectElement).value)); ($event.target as HTMLSelectElement).value=String(tolerance)">
            <option value="0.3">严格</option><option value="0.52">标准</option><option value="0.85">宽松</option>
          </select>
        </label>
        <span class="muted">从原始识别框提取，未包含手改稿</span>
      </div>
      <div class="body-grid">
        <div class="preview">
          <svg v-if="doc.dimensions.width" :viewBox="'0 0 '+doc.dimensions.width+' '+doc.dimensions.height">
            <image :href="doc.preview" width="100%" height="100%"/>
            <polygon v-for="(s,i) in source" :key="i" :points="s.points.map(p=>p.x+','+p.y).join(' ')"/>
          </svg>
          <p>{{ source.map(s=>s.text).join(' · ') || '此格没有对应原框' }}</p>
        </div>
        <div class="edit">
          <div class="line" v-if="mode==='table' && current">
            <button class="quiet" :disabled="columns>=64 || (columns+1)*grid.length>maxCells || merged" @click="insert(true)">加列</button>
            <button class="quiet" :disabled="columns<=1 || merged" @click="remove(true)">删列</button>
            <button class="quiet" :disabled="!c || merged" @click="move(-1)">左移</button>
            <button class="quiet" :disabled="c+1>=columns || merged" @click="move(1)">右移</button>
            <button class="quiet" :disabled="grid.length>=2000 || (grid.length+1)*columns>maxCells" @click="insert(false)">加行</button>
            <button class="quiet" :disabled="grid.length<=1" @click="remove(false)">删行</button>
            <button class="quiet" :disabled="c+current.span>=columns" @click="merge(grid[r],c);change()">向右合并</button>
            <button class="quiet" :disabled="current.span<=1" @click="split(grid[r],c);change()">拆分</button>
          </div>
          <div class="scroll">
            <table>
              <thead><tr><th>#</th><th v-for="j in columns" :key="j">{{mode==='table'?'列 '+j:j===1?'字段':'内容'}}</th></tr></thead>
              <tbody><tr v-for="(row,i) in grid" :key="i"><th>{{i+1}}</th>
                <template v-for="(item,j) in row" :key="j">
                  <td v-if="item.span" :colspan="item.span" :class="{active:i===r && j===c}">
                    <input :aria-label="(i+1)+' 行 '+(j+1)+' 列'" v-model="item.value" @input="change"
                      @focus="select(i,j)" :title="item.value" maxlength="32767" placeholder="留空"/>
                  </td>
                </template>
              </tr></tbody>
            </table>
          </div>
          <small class="muted">{{grid.length}} 行 × {{columns}} 列　{{merged?'调整列前请先拆分合并格，拆分后文字留在左格。':'点选单元格核对原图，可直接修改。'}}</small>
        </div>
      </div>
      <div class="line">
        <p role="status">{{note || '仅 Excel 保留合并格式'}}</p>
        <button class="quiet" :disabled="!hasContent || text===previous" @click="apply">替换校对稿</button>
        <button class="primary" :disabled="!hasContent" @click="save">导出 Excel</button>
      </div>
    </fieldset>
  </dialog>
</template>
<style scoped>
dialog{margin:auto;color:inherit;border-radius:16px;width:min(1140px,96vw);padding:20px;max-height:95vh}
dialog::backdrop{background:#10254966}
.line{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.line p{flex:1;overflow-wrap:anywhere}
fieldset,.edit{min-width:0}
fieldset>.line{margin-top:12px}
label,span{margin-left:10px;font-size:13px}
select{padding:5px;border:1px solid var(--line);border-radius:6px}
button[aria-pressed=true]{background:#e8efff;color:var(--blue)}
.body-grid{display:grid;grid-template-columns:34% 1fr;gap:16px;margin:16px 0;height:54vh}
.preview,.edit{display:flex;flex-direction:column;gap:8px;min-height:0}
.preview{background:#f2f5fa;border-radius:10px;padding:10px}
.preview svg{width:100%;min-height:0;flex:1}
.preview p{max-height:22%;overflow:auto;overflow-wrap:anywhere}
polygon{fill:#195de526;stroke:#195de5;stroke-width:2;vector-effect:non-scaling-stroke}
.edit button{font-size:13px;padding:4px 7px;min-height:30px}
.scroll{overflow:auto;border:1px solid var(--line);border-radius:8px;flex:1}
table{width:100%;border-spacing:0;border-collapse:separate}
th{background:#f2f5fa;font-size:12px;color:var(--muted);padding:8px}
thead th{position:sticky;top:0}
td{border:solid var(--line);border-width:0 1px 1px 0;min-width:120px}
input{padding:9px;width:100%;outline:none}
.active{background:#eef4ff;box-shadow:inset 0 0 0 2px var(--blue)}
</style>
