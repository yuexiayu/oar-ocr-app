<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { History, Trash2, X } from '@lucide/vue'
import { useWorkbench } from './workbench'
import { historyLimit, listRecords, type RecordData } from './history'

const doc = useWorkbench()
const dialog = ref<HTMLDialogElement>()
const records = shallowRef<RecordData[]>([])
const query = ref('')
const error = ref('')
const loading = ref(false)
const date = (time: number) => new Date(time).toLocaleString('sv-SE').slice(0, 16)
const filtered = computed(() => {
  const term = query.value.toLowerCase().trim()
  return records.value.filter(r => [r.name, date(r.time), r.draft, r.page.text].some(s => s.toLowerCase().includes(term)))
})
async function perform(action: () => Promise<void>) {
  if (loading.value) return
  loading.value = true
  error.value = ''
  try { await action() } catch (e) { error.value = String(e) }
  finally { loading.value = false }
}
function open() {
  query.value = ''
  dialog.value!.showModal()
  perform(async () => { records.value = await listRecords() })
}
function restore(item: RecordData) {
  perform(async () => { await doc.restore(item); dialog.value?.close() })
}
async function remove(record?: RecordData) {
  if (!await doc.ask(record ? '删除这条历史及保存的原图？' : '永久删除全部历史记录及保存的原图？当前列表不受影响。', record ? '删除记录' : '清空历史')) return
  perform(async () => {
    await doc.forget(record?.id)
    records.value = record ? records.value.filter(r => r.id !== record.id) : []
  })
}
</script>

<template>
  <button class="quiet history-open" :disabled="doc.busy" @click="open" aria-haspopup="dialog"><History/>历史记录</button>
  <dialog ref="dialog" class="history" aria-labelledby="history-title" @paste.stop @drop.prevent.stop
    @cancel="loading && $event.preventDefault()" @close="records = []">
    <div class="head"><h2 id="history-title">历史记录　{{ records.length }} / {{ historyLimit }}</h2>
      <button class="quiet" :disabled="loading" aria-label="关闭" @click="dialog?.close()"><X/></button>
    </div>
    <label><input v-model="doc.remember" type="checkbox"> 自动保存原图、识别结果和校对稿到本机</label>
    <p class="muted">仅保留最近 {{ historyLimit }} 条。关闭自动保存后，已有记录仍会保留。</p>
    <div class="head">
      <input v-model="query" type="search" placeholder="搜索文件名、正文或日期（年-月-日）" aria-label="搜索历史">
      <button class="quiet" :disabled="loading || !records.length" @click="remove()"><Trash2/>清空历史</button>
    </div>
    <div v-if="error" class="notice" role="alert">{{ error }}</div>
    <div class="log">
      <p v-if="!filtered.length" class="empty">{{ loading ? '正在读取…' : query ? '未找到相关记录' : '暂无历史记录' }}</p>
      <div v-for="r in filtered" :key="r.id" class="record">
        <button class="restore" :disabled="loading" @click="restore(r)">
          <b>{{ r.name }}</b>
          <span class="muted">{{ date(r.time) }}　{{ r.page.regions.length }} 个区域　{{ r.page.elapsed_ms }} ms {{ r.draft !== r.page.text ? ' · 已校对' : '' }}</span>
          <span>{{ r.draft || '无文字' }}</span>
        </button>
        <button class="quiet" :disabled="loading" :aria-label="'删除 ' + r.name" @click="remove(r)"><Trash2/></button>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.history { margin:auto; width:min(620px,94vw); max-height:90dvh; padding:20px; border-radius:16px; color:inherit; }
.history::backdrop { background:#16263d66; }
.head,.record { display:flex; align-items:center; gap:10px; }
.head { margin-bottom:14px; }
label { display:flex; align-items:center; gap:8px; }
input { accent-color:var(--blue); }
input[type=search] { flex:1; min-width:0; padding:8px 12px; border-radius:8px; border:1px solid var(--line); }
p { margin:4px 0 16px; }
.log { max-height:52vh; overflow:auto; }
.record { border-top:1px solid var(--line); padding:6px 0; }
.restore { flex:1; min-width:0; text-align:left; padding:8px; border-radius:8px; }
.restore:hover { background:#eff5ff; }
.restore>* { display:block; text-overflow:ellipsis; white-space:nowrap; overflow:hidden; }
</style>
