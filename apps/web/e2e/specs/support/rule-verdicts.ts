/**
 * OLD-3: a scripted model that reads rules beside their code and writes them again. The prompts are those of
 * `@nexgile/spec-model/rule-verdicts`; what is said of each rule is the test's.
 */
export interface Said {
  verdict: 'agrees' | 'wrong' | 'not_whole' | 'cannot_tell'
  why?: string
  needs?: string
}

const READS = 'Specs agent job: does each rule say what the code does?'
export const WRITES = 'Specs agent job: write rules again that do not say what the code does'

/** The text of a request to a model, however its parts are written. */
export const promptOf = (body: { messages?: Array<{ content?: unknown }> } | undefined): string =>
  (body?.messages ?? [])
    .flatMap(({ content }) => (Array.isArray(content) ? content.map((part: { text?: unknown }) => (typeof part?.text === 'string' ? part.text : '')) : [typeof content === 'string' ? content : '']))
    .join('\n')

/** The answer of the agent that reads or writes rules; undefined: the request is about something else. */
export function ruleAnswer(text: string, reads: (rule: string) => Said, writes: (rule: string) => string): { content: string } | undefined {
  const isReading = text.includes(READS)
  if (!isReading && !text.includes(WRITES)) return undefined
  const rules = [...text.matchAll(/<untrusted_rule rule="(R\d+)"[^>]*>\n([^\n]*)\n/g)].map(([, rule, words]) => ({ rule: rule!, words: words! }))
  const entries = rules.map(({ rule, words }) => {
    if (!isReading) return { rule, text: writes(words) }
    const { verdict, why = '', needs = null } = reads(words)
    return { rule, code_says: `What the code decides about: ${words.slice(0, 60)}`, verdict, why, needs }
  })
  return { content: `Read.\n\n\`\`\`rule-verdicts\n${JSON.stringify({ rules: entries })}\n\`\`\`` }
}
