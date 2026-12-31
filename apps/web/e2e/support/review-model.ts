/**
 * The scripted model of the browser tests of the automatic review (`pull-request-review.e2e.ts`, `pull-request-review-hosts.e2e.ts`): a thread that changes a greeting
 * and pushes, the two agents of the review, and the agent that repairs what they found.
 */
import { autoModeVerdict, isAutoModeReview, lastMessageRole, lastUserText, offeredToolName, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { landingPush, personSaid, SHOW_BRANCH } from './scripted.ts'

export const PATH = 'src/greet.ts'
export const BEFORE = 'return `Hello, ${name}!`'
export const BROKEN = 'return `Hello, ${name.trim()}!`'
export const REPAIRED = "return `Hello, ${name?.trim() || 'world'}!`"
export const TITLE = 'Greet without spaces'
export const FIX_TITLE = 'Greet the world when a name is missing'

const fenced = (value: unknown): FakeTurn => ({ content: `\`\`\`json\n${JSON.stringify(value)}\n\`\`\`` })

/** The thread and its coordinator, and the two agents of the review: the first finds a crash and something worth a note, the second one confirms both. */
export function reviewModel({ opensItself = false }: { /** The runner opens the pull request of the repair, as on every host but GitHub. */ opensItself?: boolean } = {}) {
  let started = false
  const asked: string[] = []
  const thread = (body: { messages?: Array<{ role?: string }> }, report: string): FakeTurn => {
    const [edit, bash] = [offeredToolName(body, /(^|_)edit$/)!, offeredToolName(body, /(^|_)bash$/)!]
    const results = (body.messages ?? []).filter((m) => m?.role === 'tool').length
    if (results === 0) return { toolCalls: [{ name: edit, arguments: { path: PATH, edits: [{ oldText: BEFORE, newText: BROKEN }] } }] }
    if (results === 1) return { toolCalls: [{ name: bash, arguments: { command: `git add -A && git commit -m "${TITLE}" && ${SHOW_BRANCH}` } }] }
    if (results === 2) return { toolCalls: [{ name: bash, arguments: { command: landingPush(body) } }] }
    if (results === 3) return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Names lose the spaces around them.', did: `Changed ${PATH}.` } }] }
    return { content: 'Reported.' }
  }
  /** The agent that repairs a finding: it starts from the branch of the reviewed pull request, which its task names. */
  const repair = (body: { messages?: Array<{ role?: string }> }, base: string, report: string): FakeTurn => {
    const [edit, bash] = [offeredToolName(body, /(^|_)edit$/)!, offeredToolName(body, /(^|_)bash$/)!]
    const results = (body.messages ?? []).filter((m) => m?.role === 'tool').length
    if (results === 0) asked.push('repair')
    if (results === 0) return { toolCalls: [{ name: edit, arguments: { path: PATH, edits: [{ oldText: BROKEN, newText: REPAIRED }] } }] }
    if (results === 1) return { toolCalls: [{ name: bash, arguments: { command: `git add -A && git commit -m "${FIX_TITLE}" && ${SHOW_BRANCH}` } }] }
    if (results === 2) return { toolCalls: [{ name: bash, arguments: { command: landingPush(body) } }] }
    if (results === 3 && !opensItself) return { toolCalls: [{ name: bash, arguments: { command: `gh pr create --base ${base} --head "$(${SHOW_BRANCH})" --title "${FIX_TITLE}" --body "Repairs what the review found."` } }] }
    if (results === (opensItself ? 3 : 4)) return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'A missing name greets the world.', did: `Changed ${PATH}.` } }] }
    return { content: 'Reported.' }
  }
  const respond = (body: unknown): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const said = lastUserText(body)
    if (said.includes('# Agent job: review of a pull request')) {
      const earlier = [...said.matchAll(/<untrusted_earlier_finding id="([^"]+)"/g)].map((m) => ({ id: m[1]!, state: 'solved' }))
      asked.push(earlier.length > 0 ? 'look again' : 'look')
      if (earlier.length > 0) return fenced({ summary: 'An empty name greets the world.', findings: [], earlier })
      return fenced({
        summary: 'Takes the spaces around a name away before it greets.',
        findings: [
          {
            file: PATH, line: 3, endLine: 3, code: `  ${BROKEN}`, severity: 'must', certainty: 'sure', category: 'correctness', title: 'A greeting without a name crashes', reason: '`name` may be missing, and line 3 reads `.trim()` of it.',
            failure: 'greet(undefined) throws a TypeError.', suggestion: `  ${REPAIRED}`,
          },
          { file: PATH, line: 3, endLine: 3, code: `  ${BROKEN}`, severity: 'note', certainty: 'likely', category: 'clarity', title: 'The comment above does not say it', reason: 'It says nothing about the spaces.', failure: 'Somebody reads it and trims once more.', suggestion: null },
        ],
        earlier: [],
      })
    }
    if (said.includes('# Agent job: second look at a review')) {
      asked.push('check')
      return fenced({
        findings: [...said.matchAll(/<untrusted_finding id="([^"]+)"[^>]*severity="([^"]+)"/g)].map((m) => ({ id: m[1]!, why: 'I read it.', holds: true, severity: m[2]!, certainty: 'sure' })),
        earlier: [...said.matchAll(/<untrusted_earlier_finding id="([^"]+)"/g)].map((m) => ({ id: m[1]!, state: 'solved' })),
      })
    }
    const startThread = offeredToolName(body, /start_thread$/)
    const report = offeredToolName(body, /report_to_project$/)
    const base = /starting from the branch `([^`]+)`[\s\S]*Repair what the automatic review found/.exec(JSON.stringify(body))?.[1]
    if (report && base) return repair(body as { messages?: Array<{ role?: string }> }, base, report)
    if (report) return thread(body as { messages?: Array<{ role?: string }> }, report)
    if (startThread) {
      if (started || lastMessageRole(body) !== 'user' || !personSaid(body).includes(TITLE)) return { content: 'NO_REPLY' }
      started = true
      return { toolCalls: [{ name: startThread, arguments: { title: TITLE, task: 'Take the spaces around a name away.' } }] }
    }
    return undefined
  }
  return { respond, asked }
}
