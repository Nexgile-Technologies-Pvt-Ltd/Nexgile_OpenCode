/**
 * SPC-18's scripted model for the cloud run of the Phase 4 journey (WEB-11's `scriptedModel(respond)`): the thread
 * working on `NEX-1` writes one file, commits, pushes its branch and opens a pull request titled
 * `NEX-1: Count failed sign-ins` whose body links the item, then reports it finished. Auto mode's reviewer allows,
 * the project's coordinator stays quiet, and any other request gets a plain reply.
 *
 * The same steps for staging's fake model are `infra/load/fake-llm/scripts/phase4.json` (OPS-08's format, the model id
 * `fake-phase4`); that script cannot read the task, so it pushes `HEAD` and its pull request body names the key only.
 */
import type { FakeResponder } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { autoModeVerdict, lastMessageRole, offeredToolName } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { askedBy } from '../../support/scripted.ts'

export const PHASE4_PR_TITLE = 'NEX-1: Count failed sign-ins'

/** How many tool results the thread got since its last user message (the scripted thread's step). */
function stepOf(body: unknown): number {
  const messages = (body as { messages?: Array<{ role?: string }> })?.messages ?? []
  let count = 0
  for (let i = messages.length - 1; i >= 0 && messages[i]?.role !== 'user'; i--) if (messages[i]?.role === 'tool') count++
  return count
}

/** The text of the request's first user message (a string, or the text parts of a list). */
function firstUserText(body: unknown): string {
  const first = (body as { messages?: Array<{ role: string; content: unknown }> }).messages?.find(m => m.role === 'user')
  if (typeof first?.content === 'string') return first.content
  if (Array.isArray(first?.content)) return (first.content as Array<{ text?: string }>).map(p => p.text ?? '').join('\n')
  return ''
}

/** The respond function of the journey's scripted model; `marker` goes into the file, so a run is told apart. */
export function phase4Respond(marker: string): FakeResponder {
  return (body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (askedBy(body) === 'coordinator') return { content: 'NO_REPLY' }
    if (askedBy(body) !== 'thread') return undefined
    const task = firstUserText(body)
    if (!task.includes('NEX-1')) return { content: 'Not mine.' }
    const bash = offeredToolName(body, /(^|_)bash$/)
    const report = offeredToolName(body, /report_to_project$/)
    if (!bash || !report) return { content: 'No tools.' }
    const branch = /on the branch `([^`]+)`/.exec(task)?.[1] ?? 'HEAD'
    const url = /Work item: \[NEX-1\]\(([^)\s]+)\)/.exec(task)?.[1] ?? ''
    const step = stepOf(body)
    const role = lastMessageRole(body)
    if (role === 'user' && step === 0) {
      return { toolCalls: [{ name: bash, arguments: { command: `mkdir -p src && printf 'failed sign-ins counted (${marker})\\n' > src/lockout.txt && git add src/lockout.txt && git commit -qm 'NEX-1: count failed sign-ins'` } }] }
    }
    if (role === 'tool' && step === 1) return { toolCalls: [{ name: bash, arguments: { command: `git push -u origin ${branch}` } }] }
    if (role === 'tool' && step === 2) {
      const prBody = `Counts failed sign-ins.\\n\\nWork item: [NEX-1](${url})`
      return { toolCalls: [{ name: bash, arguments: { command: `printf '${prBody}\\n' | gh pr create --base main --head ${branch} --title '${PHASE4_PR_TITLE}' --body-file -` } }] }
    }
    if (role === 'tool' && step === 3) {
      return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: `Counted failed sign-ins and opened the pull request (${marker}).`, did: 'Committed, pushed, opened the pull request.' } }] }
    }
    return { content: 'Reported.' }
  }
}
