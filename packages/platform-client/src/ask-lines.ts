/**
 * The lines of an answer of `companyMap.ask` as they come (schemas/company-map-ask.ts). The web app, and our programs on somebody's computer (USE-2 #2466), read them here. It ends with the
 * line that says what became of the question; a stream that ends before it, or that is silent for too long, is broken. The same id asks once more, and it is answered once.
 */
import type { CoworkRulesLine } from './schemas/ai-settings.ts'
import type { BudgetEnd } from './schemas/budgets.ts'
import type { MapAnswer, MapAskStep } from './schemas/company-map-ask.ts'

/** The platform says something every few seconds. */
const QUIET_MS = 45_000
/** After a line that broke. Another copy of the platform takes a question over after 20 seconds. */
export const ASK_AGAIN_MS = [500, 3_000, 10_000, 20_000] as const

/** The words by which two questions are the same one, however they were typed: the platform counts them in one way, and a list shows them once. */
export const wordsAsked = (question: string): string => question.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').replace(/[\s?!.]+$/u, '').trim()

/** Nobody of ours said no: the line broke. */
export class AskLineBroken extends Error {
  constructor() {
    super('The answer broke off.')
    this.name = 'AskLineBroken'
  }
}

type Line = { step?: { do: MapAskStep; source: string | null }; answer?: MapAnswer; error?: string; end?: BudgetEnd } & Partial<CoworkRulesLine>
/** How a question ended. `ruled: asks`: a rule for messages wants a word of the person first, and nothing was sent to a model. */
export type AskEnd = { answer: MapAnswer } | { error: string; end?: BudgetEnd } | Extract<CoworkRulesLine, { ruled: 'asks' | 'refused' }>

export async function readAskLines(
  response: Pick<Response, 'body'>, signal: AbortSignal, { onStep, onRules, quietMs = QUIET_MS }: { onStep?(step: { do: MapAskStep; source: string | null }): void; onRules?(kept: Extract<CoworkRulesLine, { ruled: 'kept' }>): void; quietMs?: number } = {},
): Promise<AskEnd> {
  const reader = response.body?.getReader()
  if (!reader) throw new AskLineBroken()
  const decoder = new TextDecoder()
  let rest = ''
  let quiet: ReturnType<typeof setTimeout> | undefined
  try {
    for (;;) {
      const next = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => { quiet = setTimeout(() => reject(new AskLineBroken()), quietMs) }),
      ]).finally(() => clearTimeout(quiet))
      signal.throwIfAborted()
      if (next.done) throw new AskLineBroken()
      rest += decoder.decode(next.value, { stream: true })
      const lines = rest.split('\n')
      rest = lines.pop()!
      for (const text of lines) {
        if (text.trim() === '') continue
        const line = JSON.parse(text) as Line
        if (line.error !== undefined) return { error: line.error, ...(line.end && { end: line.end }) }
        if (line.answer) return { answer: line.answer }
        if (line.ruled === 'asks' || line.ruled === 'refused') return line as Extract<CoworkRulesLine, { ruled: 'asks' | 'refused' }>
        if (line.ruled === 'kept') onRules?.(line as Extract<CoworkRulesLine, { ruled: 'kept' }>)
        if (line.step) onStep?.(line.step)
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
