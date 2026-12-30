/** What a request to the scripted model says, for the scripted agents of a long recovery run. */
export type Body = { messages?: Array<{ role?: string; content?: unknown; tool_calls?: unknown[] }>; tools?: unknown[] }

const wordsOf = (content: unknown): string => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((c: { text?: string }) => c.text ?? '').join('\n') : '')

/** The newest message that holds `mark`, from there on; null: none does. */
export function promptOf(body: Body, mark: string): string | null {
  const text = (body.messages ?? []).filter((m) => m.role !== 'assistant' && m.role !== 'tool').map((m) => wordsOf(m.content)).findLast((t) => t.includes(mark))
  return text === undefined ? null : text.slice(text.indexOf(mark))
}

/** How many times the model called tools already. */
export const stepOf = (body: Body): number => (body.messages ?? []).filter((m) => m.role === 'assistant' && (m.tool_calls?.length ?? 0) > 0).length
