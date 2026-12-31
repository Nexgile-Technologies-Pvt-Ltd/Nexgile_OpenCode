/**
 * DPH-5: made-up agents of the check of depth, for tests. They read the prompt as an agent does and answer in its form.
 *
 * A criterion or a question answers a case when it says so: `… (case limits)`. A source settles a case for the pages when it has the words
 * `For limits: <what holds>`. Everything else nobody knows. So a test sets what is missing by the words of its page and of its sources.
 */
export interface DepthPlay {
  /** Cases that both agents find not needed, by a reason. */
  notNeeded?: Readonly<Record<string, string>>
  /** What the reader says of a case, in place of what the words of the page say. */
  looks?(requirement: ShownPageText['requirements'][number], caseId: string, page: ShownPageText): Record<string, unknown> | undefined
  /** What the reader finds beside the sources: rows of the answer, with keys as the prompt has them. */
  findings?(page: ShownPageText): unknown[]
  /** What the reading of the sources finds. */
  notes?(prompt: string): unknown[]
  /** Where each note belongs. */
  place?(prompt: string): unknown[]
  /** Which page of the product settles each note. */
  share?(prompt: string): unknown[]
  /** Another answer for a gap than the one that its case gets here; `null`: the answer leaves it out. */
  fill?(gap: { key: string; requirement: string; caseId: string | null; finding: string | null; text: string }, page: ShownPageText): Record<string, unknown> | null | undefined
  /** Which claims of a reader, or of a question for several gaps, do not hold: what they leave open. Nothing: each holds. */
  refuse?(claim: { requirement: string; caseId: string; says: string }, page: ShownPageText): string | undefined
  /** What a criterion that names a source says beyond all of them: its words, and what they leave open. Nothing: it says only what they say. */
  further?(criterion: { key: string; text: string; names: string[] }, page: ShownPageText): { part: string; why: string } | undefined
  /** In place of the whole answer. */
  reply?(kind: DepthPromptKind, prompt: string): string | undefined
}

export type DepthPromptKind = 'look' | 'proof' | 'find' | 'fill' | 'read' | 'compare' | 'place' | 'share' | 'rests'

export interface ShownPageText {
  title: string
  requirements: Array<{ key: string; title: string; criteria: Array<{ key: string; text: string }> }>
  questions: Array<{ key: string; text: string }>
  sources: Array<{ key: string; name: string; text: string }>
  /** The other pages of the product that it is held against. */
  beside: Array<{ key: string; name: string; text: string }>
}

const KINDS: ReadonlyArray<[string, DepthPromptKind]> = [
  ['is each requirement complete', 'look'],
  ['do these claims hold', 'proof'],
  ['does the page fit its sources', 'find'],
  ['close the gaps', 'fill'],
  ['what do these sources leave open', 'read'],
  ['do these sources say the same', 'compare'],
  ['where does each note belong', 'place'],
  ['which page settles each note', 'share'],
  ['what did the writer add', 'rests'],
]
/** The prompt in what the engine sends, which puts words of its own before it. */
export const depthPromptIn = (text: string): string | null => {
  const at = text.indexOf('# Specs agent job: ')
  return at >= 0 && depthPromptKind(text.slice(at)) ? text.slice(at) : null
}
export const depthPromptKind = (prompt: string): DepthPromptKind | null => KINDS.find(([title]) => prompt.split('\n', 1)[0]!.includes(title))?.[1] ?? null

export function shownPage(prompt: string): ShownPageText {
  const [, title = '', body = ''] = /<untrusted_page title="([^"]*)">\n([\s\S]*?)\n<\/untrusted_page>/.exec(prompt) ?? []
  const requirements: ShownPageText['requirements'] = []
  const questions: ShownPageText['questions'] = []
  for (const line of body.split('\n')) {
    const [, key, text] = /^([RQ]\d+(?:\.\d+)?) (.*)$/.exec(line) ?? []
    if (!key) continue
    if (key.startsWith('Q')) questions.push({ key, text: text! })
    else if (key.includes('.')) requirements.at(-1)!.criteria.push({ key, text: text! })
    else requirements.push({ key, title: text!, criteria: [] })
  }
  const sources = [...prompt.matchAll(/<untrusted_source key="([^"]+)" kind="[^"]*" name="([^"]*)"[^>]*>\n([\s\S]*?)\n<\/untrusted_source>/g)].map((m) => ({ key: m[1]!, name: m[2]!, text: m[3]! }))
  const beside = [...prompt.matchAll(/<untrusted_page_beside key="([^"]+)" title="([^"]*)">\n([\s\S]*?)\n<\/untrusted_page_beside>/g)].map((m) => ({ key: m[1]!, name: m[2]!, text: m[3]! }))
  return { title, requirements, questions, sources, beside }
}

const saysCase = (text: string, id: string) => text.includes(`(case ${id})`)
/** The words of a source about a case. */
export function sourceOfCase(page: ShownPageText, id: string): { key: string; words: string } | null {
  for (const s of page.sources) {
    const words = new RegExp(`For ${id}: [^\\n]*`).exec(s.text)?.[0]
    if (words) return { key: s.key, words }
  }
  return null
}
const block = (tag: string, value: unknown) => `\`\`\`${tag}\n${JSON.stringify(value)}\n\`\`\``

export function depthAgent(play: DepthPlay = {}): (prompt: string) => string {
  return (prompt) => {
    const kind = depthPromptKind(prompt)
    if (!kind) throw new Error(`no prompt of the check of depth: ${prompt.slice(0, 80)}`)
    const own = play.reply?.(kind, prompt)
    if (own !== undefined) return own
    if (kind === 'read' || kind === 'compare') return block('depth-read', { rows: play.notes?.(prompt) ?? [] })
    if (kind === 'place') return block('depth-place', { notes: play.place?.(prompt) ?? [] })
    if (kind === 'share') return block('depth-share', { notes: play.share?.(prompt) ?? [] })
    const page = shownPage(prompt)
    if (kind === 'find') return block('depth-find', { findings: play.findings?.(page) ?? [] })
    if (kind === 'rests') {
      const text = new Map(page.requirements.flatMap((r) => r.criteria.map((c) => [c.key, c.text])))
      return block('depth-rests', {
        criteria: [...prompt.matchAll(/^- (R\d+\.\d+) names: (.*)$/gm)].map(([, key, names]) => {
          const said = play.further?.({ key: key!, text: text.get(key!)!, names: [...names!.matchAll(/<untrusted_words>(.*?)<\/untrusted_words>/g)].map((m) => m[1]!) }, page)
          return { criterion: key, part: said?.part ?? text.get(key!)!.split(/\s+/).slice(-3).join(' '), source: '', said: said === undefined, ...(said ? { why: said.why } : {}) }
        }),
      })
    }
    if (kind === 'proof') {
      const claims = [...prompt.matchAll(/^- (C|G)(\d+): (R\d+), (\S+): <untrusted_claim>(.*)<\/untrusted_claim>$/gm)].map(([, letter, n, key, caseId, says]) => ({ claim: `${letter}${n}`, requirement: page.requirements.find((r) => r.key === key)!.title, caseId: caseId!, says: says! }))
      return block('depth-proof', { claims: claims.map(({ claim, ...c }) => { const open = play.refuse?.(c, page); return { claim, why: open ?? 'It says so.', holds: open === undefined } }) })
    }
    if (kind === 'look') return block('depth-look', { requirements: looked(prompt, page, play) })
    const gaps = [...prompt.matchAll(/<untrusted_gap key="(G\d+)" requirement="(R\d+)" (?:case="([^"]+)"|finding="([^"]+)")>\n([\s\S]*?)\n<\/untrusted_gap>/g)]
    return block('depth-fill', {
      gaps: gaps.flatMap(([, key, requirement, caseId, finding, text]) => {
        const gap = { key: key!, requirement: requirement!, caseId: caseId ?? null, finding: finding ?? null, text: text! }
        const said = play.fill?.(gap, page)
        if (said === null) return []
        if (said) return [{ gap: key, ...said }]
        if (!caseId) return [{ gap: key, do: 'nothing', why: 'The page is right.' }]
        if (play.notNeeded?.[caseId]) return [{ gap: key, do: 'not_needed', why: play.notNeeded[caseId] }]
        const from = sourceOfCase(page, caseId)
        const title = page.requirements.find((r) => r.key === requirement)!.title
        if (from) return [{ gap: key, do: 'criteria', criteria: [{ text: `WHEN ${title} meets it THE SYSTEM SHALL do ${from.words.replace(/^For \S+: /, '').replace(/\.$/, '')} (case ${caseId}).`, from: from.key, words: from.words }] }]
        return [{ gap: key, do: 'question', question: `What happens at ${title} in the case ${caseId}?`, why: 'No source says it.', answers: [{ title: 'Refuse it', text: `IF it comes up THEN THE SYSTEM SHALL refuse it (case ${caseId}).` }, { title: 'Take it', text: `IF it comes up THEN THE SYSTEM SHALL take it (case ${caseId}).` }], ...(prompt.includes('\nP1 ') ? { who: 'P1' } : {}) }]
      }),
    })
  }
}

function looked(prompt: string, page: ShownPageText, play: DepthPlay): unknown[] {
  const all = [.../\nGo through these cases[^\n]*\n\n([\s\S]*?)\n\n/.exec(prompt)![1]!.matchAll(/^- (\S+): /gm)].map((m) => m[1]!)
  const asked = /## The requirements that you look at\n\n([\s\S]*?)\n(?:Every one|Only the cases)/.exec(prompt)![1]!
  return [...asked.matchAll(/^- (R\d+)(?:: ([^(\n]+))?/gm)].map(([, key, cases]) => {
    const requirement = page.requirements.find((r) => r.key === key)!
    const ids = cases ? cases.trim().split(/,\s*/) : all
    return {
      requirement: key,
      cases: Object.fromEntries(ids.map((id) => {
        const own = play.looks?.(requirement, id, page)
        if (own) return [id, own]
        const by = requirement.criteria.find((c) => saysCase(c.text, id))
        const question = page.questions.find((q) => saysCase(q.text, id))
        const from = sourceOfCase(page, id)
        if (by) return [id, { is: 'answered', where: by.key, words: by.text.split(/\s+/).slice(-8).join(' ') }]
        if (question) return [id, { is: 'open', where: question.key, words: question.text }]
        if (play.notNeeded?.[id]) return [id, { is: 'not_needed', why: play.notNeeded[id] }]
        return [id, from ? { is: 'missing', where: from.key, words: from.words } : { is: 'nobody', why: `Nobody says what happens (${id}).` }]
      })),
    }
  })
}
