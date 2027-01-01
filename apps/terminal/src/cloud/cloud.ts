/**
 * `nexgile cloud …`: threads in Nexgile Cloud from the terminal (docs/terminal/cloud.md). Everything goes through the API for threads, so the rights,
 * the limits and the record are those of every other door. Nothing here decides what somebody may do.
 */
import type { CoworkThreadMessage } from '@nexgile/platform-client/schemas/cowork-threads-api'
import { UsageError } from '../args'
import { EXIT, FailedError, type ExitCode } from '../exit-codes'
import { openHere, type Here } from '../here'
import type { Output } from '../output'
import { hasBrowser, NoBrowserError, openPage } from '../page'
import { Prompter } from '../plain/prompt'
import { hasInput, readInput } from '../print/input'
import { clean, fitLine, type Line } from '../screen/text'
import { cloudHelp, parseCloudArgs, type CloudArgs } from './args'
import { openCloud, surely, type CloudClient, type Out } from './client'
import { linesOf, messageJson, rowsOf, snake, text, threadJson } from './show'
import { inEach, placesOf, shortId, threadOf, type Found } from './where'

interface Given {
  args: CloudArgs
  here: Here
  cloud: CloudClient
  output: Output
  org: string | undefined
  /** Somebody sits at a terminal and can be asked */
  isWatched: boolean
}

export async function cloud(argv: string[], env: Record<string, string>, output: Output): Promise<ExitCode> {
  const args = parseCloudArgs(argv)
  if (args.command === 'help') { output.out(cloudHelp()); return EXIT.done }
  const here = openHere({ env, ...(args.folder === undefined ? {} : { folder: args.folder }) })
  here.engine.onAsking = () => { void import('../engine/key-store/asking').then(({ ASKING }) => output.note(ASKING)) }
  try {
    const given: Given = { args, here, cloud: openCloud(here, env), output, org: args.org ?? (env.NEXGILE_ORG || undefined), isWatched: !args.isJson && process.stdin.isTTY === true && process.stdout.isTTY === true }
    return await COMMANDS[args.command](given)
  } finally {
    await here.close()
  }
}

const COMMANDS: Record<Exclude<CloudArgs['command'], 'help'>, (given: Given) => Promise<ExitCode>> = { run: runIt, list, watch: watchIt, send, stop, open: openIt, diff, apply: applyIt, logs, ssh: sshIt, 'ssh-config': sshConfigIt, 'ssh-line': sshLineIt, forward: forwardIt }

// Workspaces instead of threads: what is asked and answered stands in `place.ts` and `line.ts`, and is loaded for these alone
async function sshIt({ here, args, output, org }: Given): Promise<ExitCode> { return (await import('./ssh')).cloudSsh(here, args, output, org) }
async function sshConfigIt({ here, args, output }: Given): Promise<ExitCode> { return (await import('./ssh')).cloudSshConfig(here, args, output) }
async function sshLineIt({ here, args, output }: Given): Promise<ExitCode> { return (await import('./ssh')).cloudSshLine(here, args, output) }
async function forwardIt({ here, args, output, org }: Given): Promise<ExitCode> { return (await import('./forward')).cloudForward(here, args, output, org) }

/** The one thread that a command is about, and the words after it. */
async function named(given: Given, { hasWords = false } = {}): Promise<Found & { words: string }> {
  const { args: { rest: [id, ...others], command }, cloud: client, org } = given
  if (id === undefined) throw new UsageError(`Which thread? nexgile cloud ${command} <the first characters of its id>. nexgile cloud list shows them.`)
  if (others.length && !hasWords) throw new UsageError(`nexgile cloud ${command} takes one thread.`)
  return { ...await threadOf(client, id, org), words: others.join(' ') }
}

const paramsOf = ({ organisation, thread }: Found) => ({ orgId: organisation.id, threadId: thread.id })

/** One question after the other, with a prompter that is gone afterwards: Git may ask for a password in between. */
async function asked<T>(ask: (prompter: Prompter) => Promise<T>): Promise<T> {
  const prompter = new Prompter()
  try {
    return await ask(prompter)
  } finally {
    prompter.close()
  }
}

async function runIt(given: Given): Promise<ExitCode> {
  const { args, here, cloud: client, output, org, isWatched } = given
  const { run } = await import('./run')
  const input = !args.hasNoInput && hasInput() ? await readInput(process.stdin, () => output.note('Reading the pipe. --no-input leaves it out.')) : ''
  const { target, thread } = await run({
    cloud: client, args, folder: here.folder, org, input,
    say: (line) => output.note(line),
    asking: isWatched ? {
      choose: (title, options) => asked((prompter) => prompter.choose(title, options)),
      confirm: (fact, question) => asked(async (prompter) => {
        const words = output.text([[{ text: fact, style: { tone: 'warn' } }, { text: ` ${question} [Y/n] ` }]])
        for (;;) {
          const typed = (await prompter.line(words))?.trim().toLowerCase()
          if (typed === undefined) return null
          if (typed === '' || typed === 'y' || typed === 'yes') return true
          if (typed === 'n' || typed === 'no') return false
        }
      }),
    } : null,
  })
  const { created, otherWorkspaces, ...started } = thread
  const id = shortId(thread.id)
  if (args.isJson) {
    if (!args.isWatched) { output.out(JSON.stringify({ ...threadJson(target.organisation, started), created, other_workspaces: otherWorkspaces })); return EXIT.done }
  } else {
    const where = clean(thread.workspace.name)
    const line: Line = [{ text: '✓', style: { tone: 'good' } }, { text: created ? ` Thread started in ${where}   ` : ` This key started it before, in ${where}   ` }, { text: id, style: { tone: 'accent' } }, ...(thread.link ? [{ text: `   ${thread.link}`, style: { tone: 'quiet' as const } }] : [])]
    // With --watch and without a terminal the output is for the answer alone
    if (args.isWatched && !isWatched) output.note(text([line]))
    else output.lines([line])
    if (otherWorkspaces.length) output.note(`Other workspaces of yours hold the repository too: ${otherWorkspaces.map((one) => `${clean(one.name)} (${one.id})`).join(', ')}. --workspace takes one of them.`)
    if (!args.isWatched) { output.note(`nexgile cloud watch ${id} shows it as it works.${thread.link ? '' : `\nnexgile cloud open ${id} opens it in the browser.`}`); return EXIT.done }
  }
  return follow(given, { organisation: target.organisation, thread: started }, created)
}

async function follow({ args, cloud: client, output, isWatched }: Given, found: Found, isNew: boolean): Promise<ExitCode> {
  const { watch } = await import('./watch')
  const prompter = isWatched ? new Prompter() : null
  const stop = new AbortController()
  const end = () => stop.abort()
  process.on('SIGINT', end)
  process.on('SIGTERM', end)
  try {
    return await watch({ cloud: client, found, output, isJson: args.isJson, person: prompter, isWaiting: args.isWaiting, isNew, stop: stop.signal })
  } finally {
    process.off('SIGINT', end)
    process.off('SIGTERM', end)
    prompter?.close()
  }
}

async function watchIt(given: Given): Promise<ExitCode> {
  const { organisation, thread } = await named(given)
  return follow(given, { organisation, thread }, false)
}

async function list({ args, cloud: client, output, org }: Given): Promise<ExitCode> {
  if (args.rest.length) throw new UsageError('nexgile cloud list takes no words. nexgile cloud watch <thread> shows one.')
  const limit = Math.min(args.limit ?? 25, 1_000)
  const all = (await inEach(await placesOf(client, org), async (organisation) => {
    const found: Found[] = []
    let cursor: string | null = null
    do {
      const query = { limit: Math.min(100, limit - found.length), ...(args.isEveryone ? {} : { person: 'me' as const }), ...(args.state ? { state: args.state.join(',') } : {}), ...(cursor === null ? {} : { cursor }) }
      const page: Out<'threads.list'> = await surely(() => client.call('threads.list', { params: { orgId: organisation.id }, query }))
      found.push(...page.items.map((thread) => ({ organisation, thread })))
      cursor = page.nextCursor
    } while (cursor !== null && found.length < limit)
    return found
  })).toSorted((a, b) => Date.parse(b.thread.updatedAt) - Date.parse(a.thread.updatedAt)).slice(0, limit)
  if (args.isJson) { output.out(JSON.stringify(all.map(({ organisation, thread }) => threadJson(organisation, thread)))); return EXIT.done }
  if (!all.length) {
    output.note(args.state ? 'There is no thread in this state.' : args.isEveryone ? 'There is no thread yet.' : 'You have no thread there yet. nexgile cloud run "task" --here starts one, and --everyone shows those of others.')
    return EXIT.done
  }
  output.lines(rowsOf(all, output.isTerminal ? process.stdout.columns || 80 : 120, Date.now()))
  return EXIT.done
}

async function send(given: Given): Promise<ExitCode> {
  const { args, cloud: client, output } = given
  const { words, ...found } = await named(given, { hasWords: true })
  const { question, state } = found.thread
  const written = words === '-' || words === '' ? (!args.hasNoInput && hasInput() ? (await readInput()).trim() : '') : words.trim()
  const id = shortId(found.thread.id)
  if (!written) throw new UsageError(`What do you want to tell it? nexgile cloud send ${id} "message"`)
  const isAsked = state === 'needs_you' && (question?.needs === 'question' || question?.needs === 'blocked')
  // An answer counts for this question alone: when somebody was faster, the platform says so
  const isAnswer = args.isAnswer || isAsked
  const key = crypto.randomUUID()
  const sent = await surely(() => client.call('threads.send', { params: paramsOf(found), body: isAnswer ? { answer: written } : { text: written } }, key))
  const { message, ...thread } = sent
  if (args.isJson) { output.out(JSON.stringify({ ...threadJson(found.organisation, thread), message: snake(message) })); return message.state === 'refused' ? EXIT.failed : EXIT.done }
  if (message.state === 'refused') throw new FailedError('The thread ended before it got this.')
  output.lines([[{ text: '✓', style: { tone: 'good' } }, { text: isAnswer ? ' Answered: ' : message.state === 'waiting' ? ' Sent, and it gets it in a moment: ' : ' Sent: ' }, { text: clean(thread.title) }]])
  return EXIT.done
}

async function stop(given: Given): Promise<ExitCode> {
  const { args, cloud: client, output } = given
  const found = await named(given)
  const { stopped, ...thread } = await surely(() => client.call('threads.stop', { params: paramsOf(found) }))
  if (args.isJson) output.out(JSON.stringify({ ...threadJson(found.organisation, thread), stopped }))
  else output.lines([[{ text: '✓', style: { tone: 'good' } }, { text: ` ${stopped ? 'Stopped' : 'It had ended before'}: ${clean(thread.title)}` }]])
  return EXIT.done
}

async function openIt(given: Given): Promise<ExitCode> {
  const { args, output } = given
  const { organisation, thread } = await named(given)
  const { link } = thread
  if (args.isJson) { output.out(JSON.stringify({ organisation: organisation.slug, id: thread.id, link })); return link === null ? EXIT.failed : EXIT.done }
  if (link === null) throw new FailedError('The thread has no page yet: it waits for its turn, or its workspace starts.')
  output.out(link)
  if (hasBrowser()) await openPage(link).catch((error: unknown) => { if (!(error instanceof NoBrowserError)) throw error })
  return EXIT.done
}

const colored = (line: string): Line => [/^(diff |index |--- |\+\+\+ |@@)/.test(line) ? { text: line, style: { tone: 'quiet' } } : line.startsWith('+') ? { text: line, style: { tone: 'good' } } : line.startsWith('-') ? { text: line, style: { tone: 'bad' } } : { text: line }]

async function diff(given: Given): Promise<ExitCode> {
  const { args, cloud: client, output } = given
  const found = await named(given)
  const params = paramsOf(found)
  if (args.isStat) {
    const changes = await surely(() => client.call('threads.changes', { params }))
    if (args.isJson) { output.out(JSON.stringify({ thread: found.thread.id, state: changes.state, notice: changes.notice, base: changes.base, files: snake(changes.items), more: changes.more })); return changes.state === 'read' ? EXIT.done : EXIT.failed }
    if (changes.notice !== null) throw new FailedError(`${clean(changes.notice)} ${notHere(found)}`)
    if (!changes.items.length) { output.note('The thread changed nothing.'); return EXIT.done }
    output.lines(changes.items.map((file): Line => [
      { text: `${{ added: 'new', modified: 'changed', deleted: 'deleted' }[file.status]}`.padEnd(9), style: { tone: 'quiet' } },
      { text: clean(file.path) }, ...(file.binary ? [{ text: '  no text', style: { tone: 'quiet' as const } }] : [{ text: `  +${file.added}`, style: { tone: 'good' as const } }, { text: ` -${file.removed}`, style: { tone: 'bad' as const } }]),
    ]))
    if (changes.more) output.note('There are more files than are listed.')
    return EXIT.done
  }
  const answer = await surely(() => client.call('threads.patch', { params }))
  const bytes = answer.patch ? Buffer.from(answer.patch.text, answer.patch.encoding === 'base64' ? 'base64' : 'utf8') : null
  if (args.isJson) {
    output.out(JSON.stringify({ thread: found.thread.id, state: answer.state, notice: answer.notice, base: answer.base, base_commit: answer.baseCommit, has_sent_changes: answer.sent !== null, too_large: answer.tooLarge, patch: answer.patch }))
    return answer.state === 'read' && !answer.tooLarge ? EXIT.done : EXIT.failed
  }
  if (answer.notice !== null) throw new FailedError(`${clean(answer.notice)} ${notHere(found)}`)
  if (answer.tooLarge) throw new FailedError(`The change is larger than 8 MB. ${notHere(found)}`)
  if (!bytes) { output.note('The thread changed nothing.'); return EXIT.done }
  // A terminal gets it to read, and a pipe as it is, byte by byte
  if (output.isTerminal) output.lines(clean(bytes.toString('utf8')).replace(/\n$/, '').split('\n').map(colored))
  else process.stdout.write(bytes)
  return EXIT.done
}

/** Where to look when the workspace cannot say it. */
function notHere({ thread: { branch, link, id } }: Found): string {
  return branch === null ? `Open the thread, and its workspace wakes up: ${link ?? `nexgile cloud open ${shortId(id)}`}` : `Its branch is ${clean(branch)}; nexgile cloud apply ${shortId(id)} gets it from the Git host.`
}

async function applyIt(given: Given): Promise<ExitCode> {
  const { args, cloud: client, here, output } = given
  const found = await named(given)
  const { apply, changedOf } = await import('./apply')
  const patch = await surely(() => client.call('threads.patch', { params: paramsOf(found) }))
  const applied = await apply({ folder: here.folder, thread: found.thread, patch, isCheck: args.isCheck })
  const files = applied?.files ?? []
  const conflicts = files.filter((one) => one.result === 'conflict')
  const code = conflicts.length ? EXIT.failed : EXIT.done
  if (args.isJson) { output.out(JSON.stringify({ thread: found.thread.id, checked_only: args.isCheck, files, conflicts: conflicts.length, kept: applied?.kept ?? null })); return code }
  const tell = (line: Line) => output.lines([output.isTerminal ? fitLine(line, process.stdout.columns || 80) : line])
  const changed = applied ? changedOf(applied) : []
  const isStillAtWork = found.thread.state !== 'finished' && found.thread.state !== 'failed' && found.thread.state !== 'stopped'
  for (const { path, result, change } of files) {
    if (result === 'skipped') output.note(`${clean(path)} is a repository of its own. Update it with git submodule update.`)
    else if (args.isCheck && result !== 'there') tell([{ text: { taken: { added: 'new', modified: 'changed', deleted: 'deleted' }[change], merged: 'merged', conflict: 'conflict' }[result].padEnd(9), style: { tone: result === 'conflict' ? 'warn' : 'quiet' } }, { text: clean(path) }])
  }
  if (!files.length) output.note(`The thread changed nothing${isStillAtWork ? ' yet' : ''}.`)
  else if (!changed.length) output.note('Your folder has everything of this thread already.')
  else if (args.isCheck) output.note(conflicts.length ? `${count(changed.length)} would change, and ${conflicts.length} would have a conflict. Nothing was written.` : `${count(changed.length)} would change, without a conflict. Nothing was written.`)
  else if (!conflicts.length) tell([{ text: '✓', style: { tone: 'good' } }, { text: ` ${count(changed.length)} changed in your folder, nothing overwritten` }])
  else {
    tell([{ text: '!', style: { tone: 'warn' } }, { text: ` ${count(changed.length)} changed in your folder. You and the thread changed the same lines of:` }])
    for (const { path } of conflicts) tell([{ text: `  ${clean(path)}`, style: { tone: 'warn' } }])
    output.note('Both are in the files, between <<<<<<< and >>>>>>>. Choose, then git add them. git checkout --ours <file> takes yours back, and --theirs takes the one of the thread.')
  }
  if (applied?.kept) output.note('What your files held before is in the stash: git stash show -p shows it.')
  if (isStillAtWork && changed.length) output.note('The thread is not done yet. Run this again later for the rest.')
  return code
}

const count = (files: number): string => `${files} ${files === 1 ? 'file' : 'files'}`

async function logs(given: Given): Promise<ExitCode> {
  const { args, cloud: client, output } = given
  const found = await named(given)
  const items: CoworkThreadMessage[] = []
  let after: string | undefined
  let notice: string | null = null
  for (;;) {
    const page = await surely(() => client.call('threads.messages', { params: paramsOf(found), query: { limit: 100, steps: 'true', ...(after === undefined ? {} : { after }) } }))
    items.push(...page.items)
    notice = page.notice
    after = page.items.at(-1)?.id
    if (page.nextCursor === null || after === undefined) break
  }
  const shown = args.limit === undefined ? items : items.slice(-args.limit)
  if (args.isJson) for (const item of shown) output.out(JSON.stringify(messageJson(item)))
  else output.lines(shown.flatMap((item) => linesOf(item, output.isTerminal ? process.stdout.columns || 80 : undefined)))
  if (notice === null) return EXIT.done
  const { report } = found.thread
  output.note(`${clean(notice)}${report && !args.isJson ? ' What it said last:' : ''}`)
  if (report && !args.isJson) output.out(clean(report))
  return EXIT.failed
}
