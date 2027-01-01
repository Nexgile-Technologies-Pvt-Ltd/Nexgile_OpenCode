/**
 * The model of the long walk from outside to a merged pull request (LST-1). It plays every agent of it: the threads, and the two readers of the automatic review. A
 * story is known by its cue, a word that stands in everything of it, so that several stories go on at once, also in one repository.
 *
 * A thread gets its work piece by piece, from whoever sends it: the task, a check that fails, what the review found, what a visitor wrote at the preview. Each piece
 * is a few shell commands and a report. Which piece it is at is read from the request alone, so a request that is asked a second time, as after a runner was
 * killed, gets the same answer.
 */
import { autoModeVerdict, isAutoModeReview, lastUserText, messageText, offeredToolName, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { askedBy, SHOW_BRANCH, threadBranchIn } from '../support/scripted.ts'

/** What each request costs: with the prices of `PRICES` a little more than one US cent. */
const USAGE = { prompt_tokens: 1_000, completion_tokens: 500 }
export const PRICES = { inputPrice: 3, outputPrice: 15 }

export const FINDING = 'A basket without a total crashes'
export const REPORTS = {
  task: 'The voucher is taken off once.',
  check: 'The rate is right now, and I pushed it.',
  finding: 'A basket without a total is 0 now.',
  comment: 'The button says what the visitor wrote.',
} as const
export type Piece = keyof typeof REPORTS

export const codeOf = (cue: string) => `src/${cue}.ts`
export const pageOf = (cue: string) => `site/${cue}.html`
const [BROKEN, REPAIRED] = ['return total.valueOf() * rate', 'return (total ?? 0) * rate']
/** What stands on the button of the story's page before and after the visitor's comment. */
export const [PAY, ORDER] = ['Pay now', 'Order and pay']

const code = (cue: string) => `/** The price of a basket after its voucher (${cue}). */\\nconst rate = 1\\nexport function price(total?: number): number {\\n  ${BROKEN}\\n}\\n`
const html = (cue: string) => `<!doctype html><html lang="en"><title>Shop ${cue}</title><h1>Basket ${cue}</h1><button>${PAY}</button></html>\\n`

const COMMIT = (cue: string, words: string) => `git add ${codeOf(cue)} ${pageOf(cue)} && git commit -qm '${words} ${cue}' && ${SHOW_BRANCH}`
const WORK: Record<Piece, (cue: string) => string> = {
  task: cue => `mkdir -p src site && printf '${code(cue)}' > ${codeOf(cue)} && printf '${html(cue)}' > ${pageOf(cue)} && ${COMMIT(cue, 'Take the voucher off once')}`,
  check: cue => `sed -i 's/^const rate = 1$/const rate = 0.9/' ${codeOf(cue)} && ${COMMIT(cue, 'The rate of a voucher')}`,
  finding: cue => `sed -i 's/${BROKEN.replace('*', '\\*')}/${REPAIRED}/' ${codeOf(cue)} && ${COMMIT(cue, 'A basket without a total')}`,
  comment: cue => `sed -i 's/${PAY}/${ORDER}/' ${pageOf(cue)} && ${COMMIT(cue, 'What the button says')}`,
}

/** Which pieces of work a message brings. */
const piecesIn = (text: string, cue: string): Piece[] => [
  ...(text.includes(`TASK ${cue}`) ? ['task' as const] : []),
  ...(/checks? fails? on pull request/.test(text) ? ['check' as const] : []),
  ...(text.includes(FINDING) ? ['finding' as const] : []),
  ...(text.includes(`${ORDER} ${cue}`) ? ['comment' as const] : []),
]

export const titleOf = (cue: string) => `Voucher ${cue}`
export const taskOf = (cue: string) => `TASK ${cue}: the basket takes a voucher off twice. Repair it and open a pull request.`

interface Message { role?: string; tool_calls?: unknown[] }

/** The model, and what was asked of it. */
export function storyModel() {
  const cues: string[] = []
  /** `cue piece`, each once, in the order in which the threads heard of it. */
  const heard: string[] = []
  const reviews: string[] = []
  let hold: { at: (cue: string, piece: Piece, step: number) => boolean; until: Promise<unknown>; reached(): void } | null = null
  let calls = 0
  const withUsage = (turn: FakeTurn): FakeTurn => {
    calls++
    return { usage: USAGE, ...turn }
  }

  const thread = (body: { messages?: Message[] }, cue: string): FakeTurn => {
    const shell = (command: string): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command } }] })
    // the pieces in the order in which they came, and the answers of tools since
    const pieces: Piece[] = []
    const answers: string[] = []
    for (const message of body.messages ?? []) {
      if (message.role === 'user') for (const piece of piecesIn(messageText(message), cue)) if (!pieces.includes(piece)) pieces.push(piece)
      if (message.role === 'tool') answers.push(messageText(message))
    }
    for (const piece of pieces) if (!heard.includes(`${cue} ${piece}`)) heard.push(`${cue} ${piece}`)
    const reported = answers.filter(text => text.startsWith('Report recorded')).length
    const piece = pieces[reported]
    if (!piece) return { content: 'Done.' }
    const lastReport = answers.findLastIndex(text => text.startsWith('Report recorded'))
    const since = answers.slice(lastReport + 1)
    const branch = threadBranchIn(answers)
    const turn = ((): FakeTurn => {
      // what failed, such as a push while the host was away, is tried again
      const done = since.filter(text => !/failed to push|unable to access|Could not resolve|HTTP 5\d\d|timed out|error connecting/i.test(text)).length
      if (done === 0) return shell(WORK[piece](cue))
      if (done === 1) return shell(`git push -u origin ${branch}`)
      if (piece === 'task' && done === 2) return shell(`gh pr create --base main --head ${branch} --title '${titleOf(cue)}' --body 'It was taken off twice.'`)
      return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: REPORTS[piece], did: REPORTS[piece] } }] }
    })()
    if (hold?.at(cue, piece, since.length)) {
      hold.reached()
      return { ...turn, holdUntil: hold.until }
    }
    return turn
  }

  const fenced = (value: unknown): FakeTurn => ({ content: `\`\`\`json\n${JSON.stringify(value)}\n\`\`\`` })
  const review = (said: string, cue: string): FakeTurn => {
    // the second look is asked about an earlier finding only when the first one says that it is gone
    const isSecond = said.includes('# Agent job: second look at a review')
    const earlier = [...said.matchAll(/<untrusted_earlier_finding id="([^"]+)"/g)].map(([, id]) => ({ id: id!, state: isSecond || said.includes(REPAIRED) ? 'solved' : 'open' }))
    if (isSecond) {
      return fenced({ findings: [...said.matchAll(/<untrusted_finding id="([^"]+)"[^>]*severity="([^"]+)"/g)].map(([, id, severity]) => ({ id, why: 'I read it.', holds: true, severity, certainty: 'sure' })), earlier })
    }
    reviews.push(`${cue} ${earlier.length > 0 ? 'again' : 'first'}`)
    // a later review reads only what is new, and the repairs come in any order: it finds the line where it sees it
    if (earlier.length > 0 || said.includes(REPAIRED) || !said.includes(BROKEN)) return fenced({ summary: 'The voucher is taken off once.', findings: [], earlier })
    const line = { file: codeOf(cue), line: 4, endLine: 4, code: `  ${BROKEN}` }
    return fenced({
      summary: 'Takes the voucher off once.', earlier: [],
      findings: [{ ...line, severity: 'must', certainty: 'sure', category: 'correctness', title: FINDING, reason: '`total` may be missing, as its type says.', failure: 'price() throws a TypeError.', suggestion: `  ${REPAIRED}` }],
    })
  }

  return {
    heard,
    reviews,
    /** What everything cost so far with the made-up prices, in US dollars. */
    spentUsd: (): number => calls * (USAGE.prompt_tokens * PRICES.inputPrice + USAGE.completion_tokens * PRICES.outputPrice) / 1_000_000,
    /** The next story. */
    begin(cue: string): void {
      cues.push(cue)
    },
    /** Holds the answer of a step back until it is let go, so that a test does something in the middle; resolves once the step is reached. */
    holdAt(at: (cue: string, piece: Piece, step: number) => boolean): { reached: Promise<void>; open(): void } {
      let [reached, open] = [() => {}, () => {}]
      const there = new Promise<void>((resolve) => { reached = resolve })
      const until = new Promise<void>((resolve) => { open = resolve })
      hold = { at, until, reached }
      return { reached: there, open: () => { hold = null; open() } }
    },
    respond(body: unknown): FakeTurn | undefined {
      if (isAutoModeReview(body)) return withUsage({ content: autoModeVerdict('allow') })
      const all = ((body as { messages?: Message[] }).messages ?? []).map(messageText).join('\n')
      const cue = cues.findLast(one => all.includes(one))
      const said = lastUserText(body)
      if (cue && /# Agent job: (review of a pull request|second look at a review)/.test(said)) return withUsage(review(said, cue))
      const who = askedBy(body)
      if (who === 'coordinator') return { content: 'NO_REPLY' }
      if (who !== 'thread' || !cue) return undefined
      return withUsage(thread(body as { messages?: Message[] }, cue))
    },
  }
}
export type StoryModel = ReturnType<typeof storyModel>
