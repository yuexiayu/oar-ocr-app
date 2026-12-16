<script setup lang="ts">
import { computed, ref } from 'vue'
import { FileSpreadsheet, Plus, Save, Trash2, X } from '@lucide/vue'
import type { Region } from './document.ts'
import { emptyStructure, extractStructure, type StructuredData, type StructuredTable } from './structured.ts'

const props = defineProps<{ structure: StructuredData; regions: Region[]; busy?: boolean }>()
const emit = defineEmits<{
  update: [value: StructuredData]
  selectRegion: [index: number]
}>()

const dialog = ref<HTMLDialogElement>()
const draft = ref<StructuredData>(emptyStructure())
const hasData = computed(() => draft.value.tables.length > 0 || draft.value.fields.length > 0)

function copyStructure(value: StructuredData): StructuredData {
  return {
    fields: value.fields.map(field => ({ ...field })),
    tables: value.tables.map(table => ({
      id: table.id,
      rows: table.rows.map(row => [...row]),
      regionIndices: table.regionIndices.map(row => row.map(cell => [...cell]))
    }))
  }
}

function open() {
  draft.value = copyStructure(props.structure)
  dialog.value?.showModal()
}

function columns(table: StructuredTable) {
  return Math.max(1, ...table.rows.map(row => row.length))
}

function addTable() {
  const id = 'manual-' + Date.now()
  draft.value.tables.push({ id, rows: [['', ''], ['', '']], regionIndices: [[[], []], [[], []]] })
}

function addRow(table: StructuredTable) {
  const count = columns(table)
  table.rows.push(Array(count).fill(''))
  table.regionIndices.push(Array.from({ length: count }, () => []))
}

function addColumn(table: StructuredTable) {
  for (let index = 0; index < table.rows.length; index++) {
    table.rows[index].push('')
    table.regionIndices[index].push([])
  }
}

function removeRow(table: StructuredTable, index: number) {
  if (table.rows.length <= 1) return
  table.rows.splice(index, 1)
  table.regionIndices.splice(index, 1)
}

function removeColumn(table: StructuredTable, index: number) {
  if (columns(table) <= 1) return
  for (let row = 0; row < table.rows.length; row++) {
    table.rows[row].splice(index, 1)
    table.regionIndices[row].splice(index, 1)
  }
}

function moveColumn(table: StructuredTable, index: number, offset: number) {
  const target = index + offset
  if (target < 0 || target >= columns(table)) return
  for (let row = 0; row < table.rows.length; row++) {
    const [value] = table.rows[row].splice(index, 1)
    table.rows[row].splice(target, 0, value)
    const [regions] = table.regionIndices[row].splice(index, 1)
    table.regionIndices[row].splice(target, 0, regions)
  }
}

function removeTable(table: StructuredTable) {
  draft.value.tables = draft.value.tables.filter(item => item !== table)
}

function removeField(index: number) {
  draft.value.fields.splice(index, 1)
}

function rerunDetection() {
  if (hasData.value && !window.confirm('重新自动识别会替换当前已编辑的表格和字段。继续吗？')) return
  draft.value = extractStructure(props.regions)
}

function save() {
  emit('update', copyStructure(draft.value))
  dialog.value?.close()
}

function select(index?: number) {
  if (index !== undefined && index >= 0) emit('selectRegion', index)
}
</script>

<template>
  <button class="quiet" :disabled="!regions.length || busy" aria-haspopup="dialog" @click="open">
    <FileSpreadsheet/>结构化提取
  </button>
  <dialog ref="dialog" class="structured-dialog" aria-labelledby="structured-title" @paste.stop @drop.prevent.stop @dragover.prevent.stop>
    <div class="structured-head">
      <div>
        <h2 id="structured-title">结构化提取</h2>
        <p class="muted">依据文字框位置提取规则表格和“字段：值”，可直接修订单元格。</p>
      </div>
      <button class="quiet" aria-label="关闭" @click="dialog?.close()"><X/></button>
    </div>
    <div class="structured-actions">
      <button class="quiet" @click="rerunDetection">重新自动识别</button>
      <button class="quiet" @click="addTable"><Plus/>新增表格</button>
      <button class="quiet" @click="draft.fields.push({ key: '', value: '', regionIndex: -1 })"><Plus/>新增字段</button>
      <span class="muted">{{ draft.tables.length }} 张表格 · {{ draft.fields.length }} 个字段</span>
    </div>

    <p v-if="!hasData" class="structured-empty">
      没有发现稳定的行列或冒号字段。可新增空表格后手动整理；未参与结构化的数据仍保留在原始识别稿。
    </p>

    <section v-for="(table, tableIndex) in draft.tables" :key="table.id" class="structured-table">
      <div class="structured-subhead">
        <h3>表格 {{ tableIndex + 1 }}</h3>
        <button class="quiet" @click="addRow(table)"><Plus/>加行</button>
        <button class="quiet" @click="addColumn(table)"><Plus/>加列</button>
        <button class="quiet danger" @click="removeTable(table)"><Trash2/>删除表格</button>
      </div>
      <div class="structured-grid-wrap">
        <table class="structured-grid">
          <thead><tr>
            <th>行</th>
            <th v-for="column in columns(table)" :key="column">
              <span>列 {{ column }}</span>
              <span class="column-actions">
                <button type="button" :disabled="column === 1" :aria-label="'列 ' + column + ' 左移'" @click="moveColumn(table, column - 1, -1)">←</button>
                <button type="button" :disabled="column === columns(table)" :aria-label="'列 ' + column + ' 右移'" @click="moveColumn(table, column - 1, 1)">→</button>
                <button type="button" :disabled="columns(table) <= 1" :aria-label="'删除列 ' + column" @click="removeColumn(table, column - 1)">×</button>
              </span>
            </th>
          </tr></thead>
          <tbody>
            <tr v-for="(row, rowIndex) in table.rows" :key="rowIndex">
              <th><span>{{ rowIndex + 1 }}</span><button type="button" :disabled="table.rows.length <= 1"
                :aria-label="'删除第 ' + (rowIndex + 1) + ' 行'" @click="removeRow(table, rowIndex)">×</button></th>
              <td v-for="column in columns(table)" :key="column">
                <input v-model="row[column - 1]" :aria-label="`表格 ${tableIndex + 1} 第 ${rowIndex + 1} 行第 ${column} 列`"
                  @focus="select(table.regionIndices[rowIndex]?.[column - 1]?.[0])">
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="draft.fields.length" class="structured-fields">
      <h3>提取字段</h3>
      <div v-for="(field, index) in draft.fields" :key="index" class="structured-field">
        <input v-model="field.key" aria-label="字段名" placeholder="字段名" @focus="select(field.regionIndex)">
        <input v-model="field.value" aria-label="字段值" placeholder="字段值" @focus="select(field.regionIndex)">
        <button class="quiet danger" :aria-label="'删除字段 ' + (field.key || index + 1)" @click="removeField(index)"><Trash2/></button>
      </div>
    </section>

    <div class="structured-footer">
      <span class="muted">修订结果随本机历史保存，并可导出到 Excel。</span>
      <button class="primary" @click="save"><Save/>应用修订</button>
    </div>
  </dialog>
</template>

<style scoped>
.structured-dialog { margin:auto; width:min(900px,96vw); max-height:92dvh; padding:0; border:1px solid var(--line); border-radius:15px; color:inherit; box-shadow:0 18px 65px #0d245033; }
.structured-dialog::backdrop { background:#16263d66; }
.structured-head,.structured-actions,.structured-subhead,.structured-footer,.structured-field { display:flex; align-items:center; gap:8px; }
.structured-head { padding:18px 20px 12px; border-bottom:1px solid var(--line); }
.structured-head h2,.structured-subhead h3,.structured-fields h3 { margin:0; }
.structured-head h2 { font-size:18px; }
.structured-head .muted { margin:3px 0 0; }
.structured-head>div { flex:1; min-width:0; }
.structured-actions { flex-wrap:wrap; padding:10px 20px; border-bottom:1px solid var(--line); }
.structured-actions .muted { margin-left:auto; }
.structured-empty { margin:16px 20px; padding:16px; border-radius:9px; background:#f4f7fc; color:var(--muted); }
.structured-table,.structured-fields { margin:16px 20px; }
.structured-subhead { margin-bottom:8px; }
.structured-subhead h3 { flex:1; font-size:14px; }
.structured-grid-wrap { overflow:auto; border:1px solid var(--line); border-radius:8px; }
.structured-grid { border-collapse:collapse; min-width:100%; table-layout:fixed; }
.structured-grid th,.structured-grid td { border-bottom:1px solid var(--line); border-right:1px solid var(--line); padding:5px; }
.structured-grid thead th { background:#f1f5fb; color:var(--muted); font-size:12px; text-align:left; }
.structured-grid thead th .column-actions { display:flex; gap:2px; margin-top:3px; }
.structured-grid thead button,.structured-grid tbody th button { border-radius:4px; padding:1px 4px; color:var(--muted); }
.structured-grid thead button:hover,.structured-grid tbody th button:hover { background:#e2eafa; color:var(--blue); }
.structured-grid button:disabled { opacity:.4; }
.structured-grid tbody th { width:42px; color:var(--muted); font-size:12px; font-weight:500; }
.structured-grid input,.structured-field input { width:100%; min-width:90px; padding:7px; border:1px solid transparent; border-radius:5px; }
.structured-grid input:focus,.structured-field input:focus { border-color:var(--blue); outline:2px solid #4676eb33; }
.structured-fields h3 { margin-bottom:8px; font-size:14px; }
.structured-field { margin:5px 0; }
.structured-field input:first-child { max-width:230px; }
.structured-field input:nth-child(2) { flex:1; }
.danger { color:#b54234; }
.structured-footer { position:sticky; bottom:0; justify-content:space-between; padding:12px 20px; background:white; border-top:1px solid var(--line); }
.structured-footer .muted { font-size:12px; }
@media(max-width:600px) {
  .structured-actions .muted { width:100%; margin-left:0; }
  .structured-subhead { flex-wrap:wrap; }
  .structured-subhead h3 { flex-basis:100%; }
  .structured-footer { align-items:flex-start; flex-direction:column; }
}
</style>
