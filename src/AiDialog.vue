<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { Copy, Send, Settings2, Sparkles, X } from '@lucide/vue'
import { endpointFor, findings, type Task } from './ai'
import { useWorkbench } from './workbench'

const props = defineProps<{ editor?: HTMLTextAreaElement }>()
const doc = useWorkbench()
const dialog = ref<HTMLDialogElement>()
const settings = ref<HTMLDetailsElement>()
const visible = ref(false)
const base = ref(localStorage.getItem('ai.base') ?? '')
const model = ref(localStorage.getItem('ai.model') ?? '')
const endpoint = computed(() => endpointFor(base.value))
const saved = ref(localStorage.getItem('ai.saved') ?? '')
const key = ref('')
const remember = ref(false)
const useSaved = computed(() => !!saved.value && saved.value === endpoint.value && !key.value)
const task = ref<Task>('en')
const choices = { en: '译成英文', zh: '译成中文', summary: '摘要与关键词', analysis: '智能分析' }
const selected = ref('')
const scope = ref<'all' | 'selection'>('all')
const source = computed(() => !visible.value ? '' : scope.value === 'selection' ? selected.value : doc.draft)
const length = computed(() => Array.from(source.value).length)
const lines = computed(() => length.value > 12000 ? [] : source.value.split('\n'))
const result = ref('')
const active = ref(0)
const sourcePane = ref<HTMLElement>()
const items = computed(() => result.value && ['summary','analysis'].includes(task.value)
  ? findings(result.value, source.value) : [])
const error = ref('')
const notice = ref('')
const busy = ref(false)
const confirmed = ref(false)
let generation = 0

function reset() {
  confirmed.value = false
  result.value = error.value = notice.value = ''
  active.value = 0
}
watch([source, scope, task, model, key, remember], reset, { flush: 'sync' })
watch(base, () => { key.value = ''; remember.value = false; reset() }, { flush: 'sync' })
function open() {
  reset()
  visible.value = true
  const el = props.editor
  selected.value = el ? doc.draft.slice(el.selectionStart, el.selectionEnd) : ''
  scope.value = selected.value.trim() ? 'selection' : 'all'
  settings.value!.open = !endpoint.value || !model.value
  dialog.value!.showModal()
}
function close() {
  generation++
  visible.value = false
  selected.value = ''
  busy.value = false
  key.value = ''
  remember.value = false
  reset()
}
async function forget() {
  try {
    await invoke('forget_ai_key')
    localStorage.removeItem('ai.saved')
    saved.value = key.value = ''
    remember.value = false
    reset()
    notice.value = '已清除保存的密钥'
  } catch (e) { error.value = String(e) }
}
async function send() {
  if (busy.value || !confirmed.value || !source.value.trim() || length.value > 12000) return
  const id = ++generation
  const query = { endpoint: endpoint.value, model: model.value.trim(), key: key.value.trim(),
    useSaved: useSaved.value, task: task.value, text: source.value }
  reset()
  busy.value = true
  try {
    if (!query.endpoint || !query.model) throw Error('请填写 API 地址和模型名称')
    if (remember.value && query.key) {
      await invoke('remember_ai_key', { endpoint: query.endpoint, key: query.key })
      saved.value = query.endpoint
      localStorage.setItem('ai.saved', query.endpoint)
      if (id !== generation) return
      key.value = ''
      remember.value = false
      query.useSaved = true
      query.key = ''
    }
    const answer = await invoke<string>('ask_ai', { query })
    if (id !== generation) return
    localStorage.setItem('ai.base', base.value.trim())
    localStorage.setItem('ai.model', query.model)
    result.value = answer
    settings.value!.open = false
  } catch (e) {
    if (id === generation) error.value = e instanceof Error ? e.message : String(e)
  } finally {
    if (id === generation) busy.value = false
  }
}
function locate(line: number) {
  active.value = line
  sourcePane.value?.children[line - 1]?.scrollIntoView({ block: 'center' })
}
async function copy() {
  try {
    const content = items.value.map(i => i.label + '　' + i.text + (i.source ? '（第' + i.source + '行）' : '（待核对）')).join('\n')
    await navigator.clipboard.writeText(content || result.value)
    notice.value = '已复制结果'
  } catch { notice.value = '请选中文字后按 Ctrl+C 复制' }
}
</script>

<template>
  <button class="quiet ai-open" :disabled="doc.busy" aria-haspopup="dialog" @click="open">
    <Sparkles/>AI 助手
  </button>
  <dialog ref="dialog" aria-labelledby="ai-title" @close="close" @paste.stop @drop.prevent.stop @dragover.prevent.stop>
    <div class="title"><Sparkles/><h2 id="ai-title">AI 助手</h2>
      <button class="quiet" aria-label="关闭" @click="dialog?.close()"><X/></button>
    </div>
    <details ref="settings">
      <summary><Settings2 :size="16"/> 接口设置　{{ useSaved ? '已绑定密钥' : 'Chat Completions' }}</summary>
      <fieldset :disabled="busy">
        <label>API 地址<input type="url" v-model="base" placeholder="https://example.com/v1" autocomplete="off"></label>
        <label>模型名称<input v-model="model" placeholder="服务商提供的模型 ID" autocomplete="off"></label>
        <label>API 密钥<input type="password" v-model="key" autocomplete="new-password" :placeholder="useSaved ? '已保存，填写新值可替换' : '免密服务可留空'"></label>
        <div class="line">
          <label><input type="checkbox" v-model="remember" :disabled="!key.trim()"> 发送时记住密钥（Windows 凭据管理器）</label>
          <button v-if="saved" class="quiet" @click="forget">清除已存密钥</button>
        </div>
        <p>仅支持兼容接口。成功后记住地址和模型，临时密钥关窗即清除。请勿将密钥写入地址。</p>
      </fieldset>
    </details>
    <div class="controls">
      <select aria-label="处理范围" v-model="scope" :disabled="busy">
        <option value="all">校对全文</option>
        <option value="selection" :disabled="!selected.trim()">仅选区</option>
      </select>
      <select aria-label="任务" v-model="task" :disabled="busy">
        <option v-for="(name, id) in choices" :value="id" :key="id">{{ name }}</option>
      </select>
      <span class="muted">{{ length }} / 12000 字</span>
    </div>
    <div class="panes">
      <section>
        <strong>发送预览</strong>
        <div ref="sourcePane" class="content">
          <div v-for="(line,i) in lines" :key="i" :class="{highlight: active === i + 1}" class="original">
            <small>{{ i+1 }}</small><span>{{ line }}</span>
          </div>
          <p v-if="!source">先识别图片，再打开助手。可在校对稿中选中文字。</p>
        </div>
      </section>
      <section>
        <strong>{{ choices[task] }}<button v-if="result" class="quiet" @click="copy"><Copy/>复制结果</button></strong>
        <div class="content" aria-live="polite">
          <p v-if="busy">正在等待模型返回…</p>
          <p v-else-if="!result">结果会显示在这里，校对稿保持不变。</p>
          <template v-else-if="items.length">
            <div v-for="(item,i) in items" :key="i" class="finding">
              <b>{{ item.label }}</b>
              <button v-if="item.source" @click="locate(item.source)">第 {{ item.source }} 行</button>
              <small v-else>待核对</small>
              <div class="answer">{{ item.text }}</div>
            </div>
          </template>
          <div v-else class="answer">{{ result }}</div>
        </div>
      </section>
    </div>
    <p v-if="error || length > 12000" role="alert" class="notice">{{ error || '文字超出上限，请先在校对稿中选择较短的段落。' }}</p>
    <p class="address">{{ endpoint || '请先填写接口地址' }}　{{ model }}</p>
    <p>仅发送预览文字及任务指令，不含图片。服务商可能收费。引用仅匹配原文，请核实结论。</p>
    <div class="line">
      <label><input type="checkbox" v-model="confirmed" :disabled="busy || !source.trim() || !endpoint || !model.trim()"> 确认本次发送</label>
      <span role="status">{{ notice }}</span>
      <button class="primary" :disabled="!confirmed || busy || length > 12000" @click="send"><Send/>{{ busy ? '处理中…' : '发送' }}</button>
    </div>
  </dialog>
</template>

<style scoped>
.ai-open { color:var(--blue); padding-block:0; }
dialog { margin:auto; width:min(870px,94vw); max-height:94dvh; border-radius:16px; padding:20px 24px; color:inherit; box-shadow:0 16px 50px #13244533; }
dialog,dialog .original span { color:#17253c; font-size:14px; }
dialog::backdrop { background:#14264366; }
.title,.line,.controls,strong { display:flex; gap:10px; align-items:center; justify-content:space-between; flex-wrap:wrap; }
.title>svg,b,.finding button { color:var(--blue); }
.title h2 { font-size:18px; }
details { margin:12px 0; padding:10px 14px; background:#f3f6fb; border-radius:9px; }
summary { cursor:pointer; color:#31568b; }
summary svg { display:inline; vertical-align:middle; }
fieldset,.panes { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
fieldset { padding-top:10px; }
fieldset label:first-child,fieldset .line,fieldset p { grid-column:1/-1; }
input:not([type=checkbox]),select { border:1px solid #c8d4e4; background:white; padding:6px 10px; border-radius:7px; }
input:not([type=checkbox]) { width:100%; display:block; margin-top:3px; }
input[type=checkbox] { accent-color:var(--blue); vertical-align:middle; }
label,.controls,p,.line { font-size:13px; }
.controls { justify-content:flex-start; }
.controls span { margin-left:auto; }
.panes { margin:12px 0; }
section { min-width:0; border:1px solid var(--line); border-radius:10px; }
strong { padding:0 12px; min-height:40px; border-bottom:1px solid var(--line); }
.content { height:clamp(145px,29vh,360px); overflow:auto; padding:10px 12px; overflow-wrap:anywhere; }
.original,.answer { white-space:pre-wrap; line-height:1.85; }
.original { display:flex; gap:10px; }
.original small { color:#637996; min-width:22px; text-align:right; user-select:none; }
.highlight { background:#e1ecff; }
.finding { margin-bottom:12px; }
.finding button,.finding small { margin-left:10px; font-size:12px; }
.finding small { color:#995a0d; }
p { color:var(--muted); overflow-wrap:anywhere; }
p.address { color:#234e89; }
.line { margin-top:8px; }
@media(max-width:660px) { .panes,fieldset { grid-template-columns:1fr; } dialog { padding:15px; } }
</style>
