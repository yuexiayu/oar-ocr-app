export type Task = 'zh' | 'en' | 'summary' | 'analysis' | 'correct' | 'fields'
export interface Finding { label: string; text: string; source: number | null }

export function endpointFor(base: string) {
  const value = base.trim().replace(/\/+$/, '')
  if (!value) return ''
  return value.endsWith('/chat/completions') ? value : value + '/chat/completions'
}

export function findings(raw: string, source: string): Finding[] {
  const lines = source.split('\n')
  const fallback = [{ label: '模型原文', text: raw, source: null }]
  let data: unknown
  try { data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')) }
  catch { return fallback }
  if (!Array.isArray(data) || !data.length || data.length > 30) return fallback
  const result: Finding[] = []
  for (const item of data) {
    if (typeof item?.text !== 'string' || !item.text.trim() || typeof item.label !== 'string') return fallback
    const { label, text, quote, line } = item
    const matched = Number.isInteger(line) && line > 0 && line <= lines.length &&
      typeof quote === 'string' && quote.trim() && lines[line - 1].includes(quote)
    result.push({ label, text, source: matched ? line : null })
  }
  return result
}
