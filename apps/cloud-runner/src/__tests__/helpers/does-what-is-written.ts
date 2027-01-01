import { offeredToolName, toolResultTexts, type FakeTurn } from '../../../../electron/e2e/support/fake-llm-server.ts'

/**
 * A model that does what is written in what it is told, a line each:
 * - `START <title> :: <task>`: the coordinator starts that thread. ` // ` in the task is a new line.
 * - `OFFER <title> :: <task>`: the coordinator offers that thread on a card, and the person starts it.
 * - `RUN <command>`: a thread runs that command.
 * - `STEPS <count> by <so many at a time>`: a thread runs so many small commands. Each says which it is and when it was, in milliseconds.
 * - `PROPOSE <name>`: it makes the file `<name>.txt`, commits and pushes it, and opens the pull request "Add <name>". `PROPOSE <title> :: <command>`: the
 *   command makes the change, and the pull request has that title.
 * - `REMEMBER <text>`: it writes that into the memory of its workstream.
 * - `REPORT <words>`: after all of it, it reports that it is finished. With `DELIVER <path>` lines it hands those files over.
 * - `ASK <question> :: <answer> | <answer>`: it reports that it cannot go on without an answer of the person.
 * - `SAY <words>`: it answers with these words. Without one it says what its last tool answered.
 */
export function doesWhatIsWritten(body: unknown): FakeTurn | undefined {
  const { tools, messages = [] } = body as { tools?: unknown[]; messages?: Array<{ role: string; content: unknown; tool_calls?: unknown[] }> }
  if (!tools?.length) return undefined
  const textOf = (message: { content: unknown } | undefined): string => (typeof message?.content === 'string' ? message.content : ((message?.content ?? []) as Array<{ text?: string }>).map(part => part.text ?? '').join('\n'))
  const at = messages.findLastIndex(message => message.role === 'user')
  // What the person said is told to a thread beside its task: the task alone counts. And what stands below a message because a Stop came before it was read is no order
  const written = messages.slice(0, at + 1).filter(message => message.role === 'user').map(message => textOf(message).replace(/<(person_message|earlier_message)>[\s\S]*?<\/\1>/g, ''))
  // A thread that goes on after its machine stopped does what it was told before that
  const isTold = (words: string) => /^\s*(START|OFFER|RUN|STEPS|PROPOSE|ASK|REMEMBER|REPORT|SAY) /m.test(words)
  const text = offeredToolName(body, /report_to_project$/) ? written.findLast(isTold) ?? '' : written.at(-1) ?? ''
  const did = messages.slice(at + 1)
  const lines = (word: string) => [...text.matchAll(new RegExp(`^\\s*${word} (.+)$`, 'gm'))].map(match => match[1]!)
  const call = (name: RegExp, args: (line: string) => Record<string, unknown>, word: string) => {
    const tool = offeredToolName(body, name)
    return tool ? lines(word).map(line => ({ name: tool, arguments: args(line) })) : []
  }
  // The task may have a ` :: ` of its own: what stands before the first one is the title
  const taskOf = (line: string) => { const [title, ...task] = line.split(' :: '); return { title, task: task.join(' :: ').replaceAll(' // ', '\n') } }
  const offers = offeredToolName(body, /propose_threads$/) ? lines('OFFER').map((line, i) => ({ key: `t${i + 1}`, ...taskOf(line) })) : []
  const first = [
    ...call(/start_thread$/, taskOf, 'START'),
    ...(offers.length ? [{ name: offeredToolName(body, /propose_threads$/)!, arguments: { operation: 'post', threads: offers } }] : []),
    ...call(/^bash$/i, command => ({ command }), 'RUN'),
    ...call(/project_memory_append$/, note => ({ note }), 'REMEMBER'),
  ]
  const report = [
    ...call(/report_to_project$/, summary => ({ outcome: 'finished', summary, did: summary, delivered: lines('DELIVER') }), 'REPORT'),
    ...call(/report_to_project$/, (line) => { const [text, answers] = line.split(' :: '); return { outcome: 'blocked', summary: 'It needs an answer.', did: 'It looked.', waits_on: 'An answer', question: { text, suggestions: answers!.split(' | ') } } }, 'ASK'),
  ]
  const bash = offeredToolName(body, /^bash$/i)
  // A push is a command of its own: only then is it the thread's own branch that nobody needs to be asked about
  const branch = did.flatMap(message => (message.role === 'tool' ? [...textOf(message).matchAll(/^on branch (\S+)$/gm)] : [])).at(-1)?.[1] ?? 'unknown'
  const propose = bash ? lines('PROPOSE').flatMap((line) => {
    const [name, command] = line.split(' :: ') as [string, string?]
    const title = command ? name : `Add ${name}`
    return [
      `${command ?? `echo '${name}' > '${name}.txt'`} && git add -A && git commit -q -m '${title}' && echo "on branch $(git branch --show-current)"`,
      `git push -u origin ${branch}`,
      `gh pr create --head ${branch} --base main --title '${title}' --body 'By the agent'`,
    ]
  }) : []
  const many = bash ? lines('STEPS').flatMap(line => {
    const [count, each] = line.split(' by ').map(Number) as [number, number]
    const commands = Array.from({ length: count }, (_, i) => ({ name: bash, arguments: { command: `echo "step ${i} at $(date +%s%3N)"` } }))
    return Array.from({ length: Math.ceil(count / each) }, (_, i) => commands.slice(i * each, (i + 1) * each))
  }) : []
  const steps = [first, ...many, ...propose.map(command => [{ name: bash!, arguments: { command } }]), report].filter(step => step.length)
  const done = did.filter(message => message.role === 'assistant').length
  if (steps[done]) return { toolCalls: steps[done] }
  const said = lines('SAY').join('\n')
  return said ? { content: said } : did.length ? { content: `It said: ${textOf(did.at(-1)).slice(0, 2_000)}` } : undefined
}
