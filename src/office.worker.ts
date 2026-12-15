import { officeDocument, type OfficeRequest } from './office.ts'

self.onmessage = async (event: MessageEvent<OfficeRequest>) => {
  try {
    const data = await officeDocument(event.data)
    self.postMessage({ data }, { transfer: [data] })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
