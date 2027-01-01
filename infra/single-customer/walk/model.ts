/**
 * The made-up company's model: the coordinator of a project that suggests one thread (a person starts it, which is how a workstream begins), and the thread, which repairs the failing test of `hello-world`, commits, pushes its branch and
 * merges the pull request when a person presses that. It knows nothing but these steps; whatever else asks it gets "Yes.".
 */
import { autoModeVerdict, isAutoModeReview, lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../../apps/electron/e2e/support/fake-llm-server.ts'

export const TASK = 'Fix the failing test'
const THREAD_BRANCH = /nexgile\/thread-[0-9a-z]{8}\/[0-9a-z-]+/g

export function walkModel(): (body: unknown) => FakeTurn | undefined {
  return (body) => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const report = offeredToolName(body, /report_to_project$/)
    const propose = offeredToolName(body, /propose_threads$/)
    if (propose && !report) {
      const text = lastUserText(body)
      const said = text.slice(Math.max(0, text.lastIndexOf('<event source="person"')))
      if (lastMessageRole(body) !== 'user' || !said.includes(TASK)) return { content: 'NO_REPLY' }
      // the test is repaired once; a thread with a number writes a note
      const [title, number] = said.match(/Fix the failing test(?: \((\d+)\))?/)!
      return { toolCalls: [{ name: propose, arguments: { operation: 'post', threads: [{ key: title, title, task: number ? `Write note ${number}.` : 'Fix the failing unit test.' }] } }] }
    }
    if (!report) return undefined
    const [edit, bash] = [offeredToolName(body, /(^|_)edit$/), offeredToolName(body, /(^|_)bash$/)]
    if (!edit || !bash) return { error: { status: 400, message: 'the thread has no edit and no bash' } }
    const roles = ((body as { messages?: Array<{ role?: string }> }).messages ?? []).map((one) => one.role)
    const results = roles.slice(roles.lastIndexOf('user') + 1).filter((role) => role === 'tool').length
    // a person pressed "Merge it", which is said to the thread
    const merge = lastUserText(body).match(/Merge pull request #(\d+)/)
    if (merge) return results === 0 ? { toolCalls: [{ name: bash, arguments: { command: `gh pr merge ${merge[1]} --merge` } }] } : { content: 'It is merged.' }
    const [, note, opens] = JSON.stringify(body).match(/Write note (\d+)(, and open a pull request)?\./) ?? []
    const finished = { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Fixed greet so that an empty name greets the world, and pushed the branch.', did: 'Changed src/greet.ts, one line.' } }] }
    switch (results) {
      case 0: if (note) return { toolCalls: [{ name: bash, arguments: { command: `echo "Note ${note}" >> NOTES.md` } }] }
        return { toolCalls: [{ name: edit, arguments: { path: 'src/greet.ts', edits: [{ oldText: 'return `Hello, ${name}!`', newText: "return `Hello, ${name.trim() || 'world'}!`" }] } }] }
      case 1: return { toolCalls: [{ name: bash, arguments: { command: 'git add -A && git commit -m "Fix the failing test" && git branch --show-current' } }] }
      case 2: {
        const branch = toolResultTexts(body).flatMap((text) => text.match(THREAD_BRANCH) ?? []).at(-1)
        return branch ? { toolCalls: [{ name: bash, arguments: { command: `git push -u origin ${branch}` } }] } : { content: 'I do not know my branch.' }
      }
      case 3: {
        if (!opens) return finished
        const branch = toolResultTexts(body).flatMap((text) => text.match(THREAD_BRANCH) ?? []).at(-1)
        return { toolCalls: [{ name: bash, arguments: { command: `gh pr create --base main --head ${branch} --title "${TASK} (${note})" --body "As the nightly build asked."` } }] }
      }
      case 4: return opens ? finished : { content: 'Reported.' }
      default: return { content: 'Reported.' }
    }
  }
}
