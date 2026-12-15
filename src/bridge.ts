import { invoke, isTauri } from '@tauri-apps/api/core'
import { imageExtension, type Page } from './document.ts'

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

export async function saveText(text: string, filename: string) {
  if (desktop) return invoke<boolean>('save_text', { text })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  link.download = filename.replace(/\.[^.]+$/, '') + '.txt'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  return true
}
