import { invoke, isTauri } from '@tauri-apps/api/core'
import { imageExtension, type Page, type Region } from './document.ts'
import type { OfficeRequest } from './office.ts'
import type { StructuredData } from './structured.ts'

export const desktop = isTauri()

export type Backend = 'native' | 'cli' | 'web'

export async function engineBackend(): Promise<Backend> {
  if (desktop) return invoke<Backend>('engine_backend')
  const response = await fetch('/api/health')
  if (!response.ok || !(await response.json()).ok) throw Error('本地服务不可用')
  return 'web'
}

export async function recognize(file: File, signal: AbortSignal): Promise<Page> {
  const ext = imageExtension(file)
  if (desktop) {
    const data = await file.arrayBuffer()
    signal.throwIfAborted()
    const jobId = crypto.randomUUID()
    const cancel = () => {
      void invoke('cancel_ocr', { jobId }).catch(e => console.warn('取消通知未送达', e))
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      return await invoke<Page>('recognize', data, {
        headers: { 'x-image-ext': ext, 'x-job-id': jobId }
      })
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
  const name = file.name.includes('.') ? file.name : 'paste.' + ext
  const resp = await fetch('/api/ocr?filename=' + encodeURIComponent(name), {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file, signal
  })
  if (!resp.headers.get('Content-Type')?.includes('application/json')) {
    throw Error('无法连接本地服务，请检查 Python 服务是否运行在 8765 端口')
  }
  const data = await resp.json()
  if (!resp.ok || !data.ok) throw Error(data.error || '识别失败')
  return { text: data.text, regions: data.regions, elapsed_ms: data.elapsed_ms, orientation_angle: data.orientation_angle }
}

export type Format = 'txt' | 'docx' | 'xlsx' | 'pdf'

function generate(request: OfficeRequest) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const worker = new Worker(new URL('./office.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      worker.terminate()
      if (data.error) reject(Error(data.error))
      else resolve(data.data)
    }
    worker.onerror = () => {
      worker.terminate()
      reject(Error('文档生成模块无法加载，请重启后重试'))
    }
    try { worker.postMessage(request) } catch (error) { worker.terminate(); reject(error) }
  })
}

function exportStem(filename: string) {
  return filename.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '').trim() || '图片'
}

export async function saveDocument(
  format: Format,
  text: string,
  filename: string,
  regions?: Region[],
  grid?: OfficeRequest['grid'],
  structure?: StructuredData
) {
  if (!text) throw Error('校对稿为空')
  const name = exportStem(filename)

  // WebView2 renders the dedicated print layout, so PDF has no binary input.
  const data = format === 'pdf' ? new ArrayBuffer(0) : format === 'txt'
    ? new TextEncoder().encode(text).buffer : await generate({ format, text, regions, grid, structure })
  if (desktop) {
    const saved = await invoke<boolean>('save_document', data, {
      headers: { 'x-format': format, 'x-name': encodeURIComponent(name) }
    })
    return saved ? '已保存 ' + format.toUpperCase() : ''
  }
  if (format === 'pdf') {
    window.print()
    return '已打开打印窗口'
  }
  const mime = {
    txt: 'text/plain;charset=utf-8',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([data], { type: mime[format] }))
  link.download = name + '-识别结果.' + format
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  return '已发起下载'
}

export async function saveScan(image: File, original: string) {
  if (desktop) return invoke<boolean>('save_document', await image.arrayBuffer(), {
    headers: { 'x-format': 'png', 'x-name': encodeURIComponent(exportStem(original)) }
  })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(image)
  a.download = image.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
  return true
}
