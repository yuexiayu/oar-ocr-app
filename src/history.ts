import type { Page } from './document.ts'
import type { StructuredData } from './structured.ts'

export interface RecordData {
  id: string
  name: string
  time: number
  page: Page
  draft: string
  structure?: StructuredData
}

let opening: Promise<IDBDatabase> | undefined
function database() {
  if (!opening) opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('ocr-workbench-history', 1)
    request.onupgradeneeded = () => {
      const db = request.result
      db.createObjectStore('records', { keyPath: 'id' }).createIndex('time', 'time')
      db.createObjectStore('images')
    }
    request.onerror = () => { opening = undefined; reject(request.error) }
    request.onsuccess = () => resolve(request.result)
  })
  return opening
}

async function transaction<T>(mode: IDBTransactionMode, work: (tx: IDBTransaction, set: (value: T) => void) => void) {
  const db = await database()
  return new Promise<T>((resolve, reject) => {
    let result: T
    const tx = db.transaction(['records', 'images'], mode)
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(tx.error ?? Error('本地存储不可用'))
    try { work(tx, value => { result = value }) }
    catch (e) { tx.abort(); reject(e) }
  })
}

export const historyLimit = 50

export function listRecords() {
  return transaction<RecordData[]>('readonly', (tx, set) => {
    const request = tx.objectStore('records').index('time').getAll()
    request.onsuccess = () => set(request.result.reverse())
  })
}

export function readImage(id: string) {
  return transaction<File | undefined>('readonly', (tx, set) => {
    const request = tx.objectStore('images').get(id)
    request.onsuccess = () => set(request.result)
  })
}

export async function archive(file: File, page: Page, structure?: StructuredData) {
  // Copy the bytes so the record remains usable after moving the source file.
  const image = new File([await file.arrayBuffer()], file.name, { type: file.type })
  const item: RecordData = { id: crypto.randomUUID(), name: file.name, time: Date.now(), draft: page.text, page, structure }
  await transaction<void>('readwrite', tx => {
    const records = tx.objectStore('records')
    const images = tx.objectStore('images')
    records.add(item)
    images.add(image, item.id)
    const keys = records.index('time').getAllKeys()
    keys.onsuccess = () => {
      for (const id of keys.result.slice(0, -historyLimit)) {
        records.delete(id)
        images.delete(id)
      }
    }
  })
  return item.id
}

export function saveDraft(id: string, draft: string) {
  return transaction<boolean>('readwrite', (tx, set) => {
    const store = tx.objectStore('records')
    const get = store.get(id)
    get.onsuccess = () => {
      if (get.result) store.put({ ...get.result, draft })
      set(!!get.result)
    }
  })
}

export function saveStructure(id: string, structure: StructuredData) {
  return transaction<boolean>('readwrite', (tx, set) => {
    const store = tx.objectStore('records')
    const get = store.get(id)
    get.onsuccess = () => {
      if (get.result) store.put({ ...get.result, structure })
      set(!!get.result)
    }
  })
}

export function erase(id?: string) {
  return transaction<void>('readwrite', tx => {
    for (const name of ['images', 'records']) {
      const store = tx.objectStore(name)
      if (id === undefined) store.clear()
      else store.delete(id)
    }
  })
}
