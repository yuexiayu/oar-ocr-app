export interface Region {
  text: string
  confidence: number | null
  points: { x: number; y: number }[]
}

export interface Page {
  text: string
  regions: Region[]
  elapsed_ms: number
  orientation_angle: number | null
}

export function imageExtension(file: Pick<File, 'name' | 'type' | 'size'>) {
  if (!file.size || file.size > 60 * 1024 * 1024) throw Error('请选择非空且不超过 60 MiB 的图片')
  const ext = file.name.split('.').at(-1)?.toLowerCase() ?? ''
  const format = file.name.includes('.') ? ext : file.type.split('/')[1]
  if (!/^(png|jpe?g|bmp|webp|gif|tiff?)$/.test(format)) throw Error('不支持该格式，请选择 PNG、JPG、BMP、WebP、GIF 或 TIFF 图片')
  return format
}

// Limit full-text selection to an unchanged transcript. Edited paragraphs can have different line breaks.
export function regionRange(regions: Region[], index: number, draft: string) {
  if (!regions[index]?.text) return null
  const lines = regions.map(r => r.text).filter(Boolean)
  if (lines.join('\n') !== draft) return null
  const start = regions.slice(0, index).reduce((n, r) => n + (r.text ? r.text.length + 1 : 0), 0)
  return [start, start + regions[index].text.length] as const
}
