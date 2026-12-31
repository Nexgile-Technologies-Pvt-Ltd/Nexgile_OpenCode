/**
 * `nexgile setup`: what a person set up in other tools, looked at and taken over (docs/desktop/bring-your-setup.md). It says what the page **Bring your setup** of
 * the app says, in its words. A look writes nothing; what is taken over is what is ticked, after a yes.
 */
import { existsSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { canTake, groupItems, highlightsOf, isTicked, type SetupGroup } from '@nexgile/app-ui/renderer/components/bring-setup/groups.ts'
import { becomesText, highlightText, kindTitle, namesText, noteText, problemText, stateText, titleOf, toolName, type NoteWords } from '@nexgile/app-ui/renderer/components/bring-setup/words.ts'
import { SETUP_KINDS, type SetupItem, type SetupKind, type SetupLook, type SetupProblem } from '@nexgile/shared/setup-import/types'
import { UsageError, type Args } from '../args'
import { EXIT, type ExitCode } from '../exit-codes'
import type { Here } from '../here'
import type { Output } from '../output'
import { Prompter } from '../plain/prompt'
import { hasInput, readInput } from '../print/input'
import { clean, cleanVisibly, hardWrap, lineWidth, pad, wrap, type Line } from '../screen/text'
import { t } from '../words'

const W = 'settings.bringSetup'
const USAGE = [
  'nexgile setup                      What other tools have here and in your home folder, and what it becomes',
  'nexgile setup <kind or id> …       The same for these only: commands, skills, hooks, …',
  'nexgile setup --yes                Take over what is ticked, without a question',
  'nexgile setup --out <file>         Write the setup of this computer into a file, without its keys, for a cloud workspace',
  'nexgile setup keys [source]        Enter the keys of sources that were taken over',
  'nexgile setup allow <name>         Let the commands of a command or skill run, after you have read them',
].join('\n')
const NO_WORDS: NoteWords = { action: (id) => id, key: (hotkey) => hotkey }
const MARGIN: Line = [{ text: '        ' }]

/** `commands`, `command`: a kind. Everything else is the id of an entry. */
const KINDS = new Map<string, SetupKind>(SETUP_KINDS.flatMap((kind) => [[kind, kind], [`${kind}s`, kind]] as const))
KINDS.set('memories', 'memory')

/** What a person named on the line: these entries, ticked. A kind ticks what the page would tick, and hooks, which arrive switched off anyway. */
export function chosenBy(items: readonly SetupItem[], names: readonly string[]): { shown: SetupItem[]; ticks: Map<string, boolean> } {
  const ticks = new Map<string, boolean>()
  if (!names.length) return { shown: [...items], ticks }
  const shown = new Set<SetupItem>()
  for (const name of names) {
    const kind = KINDS.get(name.toLowerCase())
    const found = kind ? items.filter((item) => item.kind === kind) : items.filter((item) => item.id === name)
    if (!found.length && !kind) throw new UsageError(`There is nothing "${name}" here. A kind is one of: ${SETUP_KINDS.map((one) => (one === 'instructions' || one === 'memory' || one === 'other' ? one : `${one}s`)).join(', ')}. nexgile setup --all shows each thing with its id.`)
    for (const item of found) { shown.add(item); ticks.set(item.id, !kind || item.isTicked || (item.kind === 'hook' && item.state !== 'exists')) }
  }
  return { shown: items.filter((item) => shown.has(item)), ticks }
}

export async function setup(here: Here, args: Args, output: Output): Promise<ExitCode> {
  const [what, ...rest] = args.rest
  if (args.out !== undefined) {
    if (what !== undefined) throw new UsageError(`Nothing goes with --out.\n${USAGE}`)
    return writeSetup(here, args.out, args.isYes, output)
  }
  if (what === 'help') throw new UsageError(USAGE)
  if (what === 'keys') return keys(here, rest, args, output)
  if (what === 'allow') return allow(here, rest, args, output)

  const { api, workspace } = await open(here)
  let look = await api.lookAtSetup(workspace, here.folder)
  const { shown, ticks } = chosenBy(look.items, args.rest)
  const chosen = (): SetupItem[] => shown.filter((item) => isTicked(item, ticks))
  if (args.isJson && !args.isYes) { output.out(JSON.stringify(lookForPrograms(look, shown, ticks))); return EXIT.done }

  if (!args.isYes) {
    output.lines(table(shown, ticks, output.cells, args.isAll))
    if (!look.items.length) return EXIT.done
    if (!shown.some(canTake)) { output.lines(waiting(look, output.cells)); return EXIT.done }
    if (process.stdin.isTTY !== true || !output.isTerminal) { output.note('Nothing was written. nexgile setup --yes takes over what is ticked.'); return EXIT.done }
    const answer = await ask(shown, ticks, output)
    if (answer !== 'take') { output.note('Nothing was written.'); return answer === 'stopped' ? EXIT.interrupted : EXIT.done }
  }

  const items = chosen()
  if (!items.length) {
    if (args.isJson) output.out(JSON.stringify({ taken: [], problems: [], waiting: waitingForPrograms(look) }))
    else output.note(t(`${W}.result.nothing`))
    return EXIT.done
  }
  const result = await api.takeSetup(workspace, here.folder, items.map(({ id, print }) => ({ id, print })))
  look = result.look
  if (args.isJson) output.out(JSON.stringify({ taken: result.taken.map(({ id }) => id), problems: result.problems.map((problem) => ({ id: problem.id, reason: problem.reason, text: clean(problemText(t, problem)) })), waiting: waitingForPrograms(look) }))
  else output.lines([...outcome(items, result.taken.length, result.problems, output.cells), ...waiting(look, output.cells)])
  return result.problems.length ? EXIT.failed : EXIT.done
}

async function open(here: Here) {
  const { engine } = here
  await engine.open()
  const workspace = await here.workspaceId()
  await engine.useWorkspace(workspace)
  return { api: engine.api, workspace }
}

// ── what a look found ───────────────────────────────────────────────────

/** A line for each kind, with a number to name it by; `isAll`: also each entry with its file and its reasons */
export function table(items: readonly SetupItem[], ticks: ReadonlyMap<string, boolean>, cells: number, isAll = false): Line[] {
  if (!items.length) return [...wrap([{ text: t(`${W}.empty.title`), style: { bold: true } }], cells), ...wrap([{ text: t(`${W}.empty.text`) }], cells)]
  const { groups, here, left } = groupItems(items)
  const out: Line[] = [...wrap([{ text: t(`${W}.lead.repositoryAndHome`) }], cells), []]
  groups.forEach((group, index) => {
    const on = group.takeable.filter((item) => isTicked(item, ticks))
    const mark = !group.takeable.length ? '   ' : !on.length ? '[ ]' : on.length === group.takeable.length ? '[x]' : '[-]'
    const first: Line = [...pad([{ text: String(index + 1) }], 4), { text: mark, ...(on.length ? { style: { tone: 'good' as const } } : {}) }, { text: ' ' }]
    out.push(...wrap([{ text: kindTitle(t, group.kind, group.items.length), style: { bold: true } }, { text: `: ${clean(becomesText(t, group, false))}` }], cells, first, MARGIN))
    if (!isAll) out.push(...wrap([{ text: clean(namesText(t, group.items)), style: { tone: 'quiet' } }], cells, MARGIN))
    for (const highlight of highlightsOf(group)) out.push(...wrap([{ text: clean(highlightText(t, highlight, NO_WORDS)), style: { tone: highlight.kind === 'fewer' ? 'good' : 'warn' } }], cells, MARGIN))
    if (isAll) out.push(...group.items.flatMap((item) => entry(item, ticks, cells)))
  })
  const quiet = (title: string, why: string, list: readonly SetupItem[]): void => {
    out.push(...wrap([{ text: title }, { text: `: ${why}`, style: { tone: 'quiet' } }], cells, [{ text: '    -   ' }], MARGIN))
    if (isAll) out.push(...list.flatMap((item) => entry(item, ticks, cells)))
  }
  if (here.length) quiet(t(`${W}.here`, { count: here.length }), t(`${W}.hereText`), here)
  for (const { items: list } of left) {
    // One sentence for all of them; what differs stands beside each one
    const [note] = list[0]!.notes
    const isSame = note !== undefined && (list.length === 1 || !Object.keys(note.params ?? {}).length)
    quiet(clean(namesText(t, list, 3)), clean(isSame ? `${t(`${W}.leftOut`)}. ${noteText(t, note, NO_WORDS)}` : t(`${W}.leftOut`)), list)
  }
  return isAll ? out : [...out, [], ...wrap([{ text: 'nexgile setup --all shows each thing, with its file and the reason.', style: { tone: 'quiet' } }], cells)]
}

function entry(item: SetupItem, ticks: ReadonlyMap<string, boolean>, cells: number): Line[] {
  const margin: Line = [{ text: '          ' }]
  const mark = canTake(item) ? (isTicked(item, ticks) ? '[x] ' : '[ ] ') : ''
  return [
    ...wrap([{ text: `${mark}${clean(titleOf(t, item))}` }, { text: `  ${toolName(item.tool)}`, style: { tone: 'quiet' } }], cells, MARGIN, margin),
    ...hardWrapped(`${clean(item.from)}${canTake(item) ? ` → ${clean(stateText(t, item))}` : ''}`, cells, margin),
    ...hardWrapped(clean(item.id), cells, margin),
    ...item.notes.flatMap((note) => wrap([{ text: clean(noteText(t, note, NO_WORDS)) }], cells, margin)),
    ...(item.rights ? wrap([{ text: t(`${W}.look.${item.rights}`), style: { tone: item.rights === 'more' ? 'warn' : 'good' } }], cells, margin) : []),
  ]
}
/** Paths and commands are cut where the line ends, and nowhere else: they are copied */
const hardWrapped = (text: string, cells: number, margin: Line): Line[] =>
  text.split('\n').flatMap((line) => hardWrap(line, Math.max(10, cells - 10), { tone: 'quiet' })).map((line) => [...margin, ...line])

function outcome(items: readonly SetupItem[], taken: number, problems: readonly SetupProblem[], cells: number): Line[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  const done = items.filter((item) => !problems.some(({ id }) => id === item.id))
  const isOff = done.some((item) => item.isOff)
  return [
    ...wrap([{ text: taken ? t(`${W}.result.done`, { count: taken }) : t(`${W}.result.nothing`), style: { bold: true } }, ...(isOff ? [{ text: ` ${t(`${W}.result.off`)}` }] : [])], cells),
    ...(done.some((item) => item.becomes?.startsWith('.nexgile/')) ? wrap([{ text: t(`${W}.result.repository`) }], cells) : []),
    ...(problems.length ? wrap([{ text: t(`${W}.result.problems`, { count: problems.length }) }], cells) : []),
    ...problems.flatMap((problem) => wrap([{ text: `${clean(byId.has(problem.id) ? titleOf(t, byId.get(problem.id)!) : problem.id)}: ${clean(problemText(t, problem))}`, style: { tone: 'bad' } }], cells, [{ text: '  ' }])),
  ]
}

function waiting({ waiting: sources, switchedOff }: Pick<SetupLook, 'waiting' | 'switchedOff'>, cells: number): Line[] {
  const missing = sources.map((source) => ({ source, count: source.secrets.filter((secret) => !secret.isSet).length })).filter(({ count }) => count)
  if (!missing.length && !switchedOff.length) return []
  // The command stays on one line, so that it can be copied
  const row = (text: string, command: string): Line[] => {
    const [words, call]: [Line, Line] = [[{ text: `  ${clean(text)}  ` }], [{ text: clean(command), style: { tone: 'accent' } }]]
    return lineWidth([...words, ...call]) <= cells ? [[...words, ...call]] : [...wrap([{ text: clean(text) }], cells, [{ text: '  ' }]), [{ text: '    ' }, ...call]]
  }
  return [
    [], [{ text: t(`${W}.waiting.title`), style: { bold: true } }],
    ...missing.flatMap(({ source, count }) => row(`${source.name}: ${t(`${W}.waiting.missing`, { count })}`, `nexgile setup keys ${source.name}`)),
    ...switchedOff.flatMap((one) => row(t(`${W}.waiting.off`, { name: one.kind === 'command' ? `/${one.name}` : one.name }), `nexgile setup allow ${one.name}`)),
  ]
}

const waitingForPrograms = (look: SetupLook) => ({
  keys: look.waiting.flatMap((source) => source.secrets.filter((secret) => !secret.isSet).map((secret) => ({ source: source.name, name: secret.name }))),
  switched_off: look.switchedOff.map(({ kind, name, path }) => ({ kind, name, path })),
})
function lookForPrograms(look: SetupLook, shown: readonly SetupItem[], ticks: ReadonlyMap<string, boolean>) {
  return {
    repository: look.repository ?? null,
    items: shown.map((item) => ({
      id: item.id, kind: item.kind, scope: item.scope, tool: item.tool, name: item.name, from: item.from, becomes: item.becomes ?? null, paths: item.paths ?? [], state: item.state, ticked: isTicked(item, ticks), switched_off: item.isOff === true,
      rights: item.rights ?? null, text: item.text ?? null, keys: (item.secrets ?? []).map(({ name }) => name), reasons: item.notes.map((note) => ({ key: note.key, text: clean(noteText(t, note, NO_WORDS)) })),
    })),
    waiting: waitingForPrograms(look),
  }
}

// ── the person ──────────────────────────────────────────────────────────

/** Ticks and looks until there is a yes or a no. The numbers are those of the table, and stay the same. */
async function ask(items: readonly SetupItem[], ticks: Map<string, boolean>, output: Output): Promise<'take' | 'leave' | 'stopped'> {
  const { groups } = groupItems(items)
  const prompter = new Prompter()
  let isStopped = false
  prompter.onInterrupt = () => { isStopped = true; prompter.close() }
  try {
    output.lines([[]])
    for (;;) {
      const count = items.filter((item) => isTicked(item, ticks)).length
      const line = await prompter.line(`y: take over ${count} · a number: change its tick · ? and a number: read it · Enter: leave › `)
      if (line === null) return isStopped ? 'stopped' : 'leave'
      const text = line.trim().toLowerCase()
      if (text === '' || text === 'n' || text === 'no' || text === 'q') return 'leave'
      if (text === 'y' || text === 'yes') {
        if (count) return 'take'
        output.note(t(`${W}.nothingTicked`))
        continue
      }
      const wanted = /^(\?\s*)?(\d+)(\s*\?)?$/.exec(text)
      const group = wanted ? groups[Number(wanted[2]) - 1] : undefined
      if (!group) { output.note(`Write y, a number from 1 to ${groups.length}, or nothing to leave everything as it is.`); continue }
      if (wanted![1] || wanted![3]) output.lines(read(group, ticks, output.cells))
      else {
        toggle(group, ticks)
        output.lines(table(items, ticks, output.cells))
      }
    }
  } finally {
    prompter.close()
  }
}

/** As the switch of the page: off, or on again as it was offered */
export function toggle({ takeable }: SetupGroup, ticks: Map<string, boolean>): void {
  const isOn = takeable.some((item) => isTicked(item, ticks))
  const offered = takeable.filter((item) => item.isTicked)
  for (const item of takeable) ticks.set(item.id, !isOn && (!offered.length || offered.includes(item)))
}

/** Each entry, and word for word what would run */
const read = (group: SetupGroup, ticks: ReadonlyMap<string, boolean>, cells: number): Line[] =>
  group.items.flatMap((item) => [...entry(item, ticks, cells), ...(item.text && item.kind !== 'permission' ? wordForWord(item.text, cells) : []), []])
const wordForWord = (text: string, cells: number): Line[] =>
  cleanVisibly(text).trimEnd().split('\n').flatMap((line) => hardWrap(line, Math.max(10, cells - 12))).map((line) => [{ text: '          │ ', style: { tone: 'quiet' as const } }, ...line])

// ── a file for a cloud workspace ────────────────────────────────────────

async function writeSetup(here: Here, out: string, isYes: boolean, output: Output): Promise<ExitCode> {
  const path = resolve(out)
  if (out !== '-' && existsSync(path) && !isYes) throw new UsageError(`${out} is there already. Name another file, or add --yes to write over it.`)
  const { api } = await open(here)
  const home = await api.collectHomeSetup(basename(here.folder))
  const text = `${JSON.stringify({ setup: home })}\n`
  if (out === '-') { output.out(text.trimEnd()); return EXIT.done }
  try {
    writeFileSync(path, text, { mode: 0o600, flag: isYes ? 'w' : 'wx' })
  } catch (error) {
    throw new Error(`${out} could not be written: ${(error as Error).message}`)
  }
  const left = home.files.filter((file) => file.left === 'keyInside')
  output.note(`${home.files.length} ${home.files.length === 1 ? 'file' : 'files'} of your home folder ${home.files.length === 1 ? 'is' : 'are'} in ${join(realpathSync(dirname(path)), basename(path))}. Your keys are not in it.`)
  if (left.length) output.note(`Only by name, because a key stands in the middle of them: ${left.map((file) => clean(file.path)).join(', ')}`)
  output.note('Choose this file in the cloud workspace under Settings, Bring your setup.')
  return EXIT.done
}

// ── what waits after taking over ────────────────────────────────────────

/** Keys are typed and not shown, or come through the pipe as `NAME=value`. They never stand in the command: that would stay in the shell's history. */
async function keys(here: Here, [name, extra]: string[], { isJson }: Args, output: Output): Promise<ExitCode> {
  if (extra !== undefined) throw new UsageError(`A key does not belong into the command: it would stay in the history of the shell. Type it after: nexgile setup keys ${name}`)
  const piped = hasInput() ? await readInput() : ''
  const { api, workspace } = await open(here)
  const { waiting: all } = await api.lookAtSetup(workspace, here.folder)
  const sources = name === undefined ? all : all.filter((source) => source.name === name || source.id === name)
  if (name !== undefined && !sources.length) throw new UsageError(`No source "${name}" waits for a key.${all.length ? ` There are: ${all.map((source) => clean(source.name)).join(', ')}.` : ''}`)
  if (isJson && !piped) { output.out(JSON.stringify(all.map((source) => ({ source: source.name, id: source.id, keys: source.secrets.map((secret) => ({ name: secret.name, set: secret.isSet })) })))); return EXIT.done }
  if (!sources.length) { output.note('No source waits for a key.'); return EXIT.done }

  if (piped.trim()) {
    if (sources.length > 1) throw new UsageError(`Whose keys are they? nexgile setup keys <${sources.map((source) => clean(source.name)).join('|')}>`)
    const [source] = sources
    const values = piped.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
      const [, key, value] = /^\s*([^=\s]+)\s*=(.*)$/.exec(line) ?? []
      const secret = source!.secrets.find((one) => one.name === key)
      if (!secret || !value?.trim()) throw new UsageError(`Each line of the pipe is NAME=value, with one of these names: ${source!.secrets.map((one) => one.name).join(', ')}.`)
      return { place: secret.place, name: secret.name, value: value.trim() }
    })
    await api.setSetupKeys(workspace, here.folder, source!.id, values)
    output.note(`Saved: ${values.map((one) => one.name).join(', ')}. ${t(`${W}.waiting.sourceText`)}`)
    return EXIT.done
  }
  if (process.stdin.isTTY !== true) throw new UsageError('Nobody can type a key here. Send it through the pipe: echo "NAME=$MY_KEY" | nexgile setup keys <source>')
  const prompter = new Prompter()
  let saved = 0
  try {
    for (const source of sources) {
      const values: Array<{ place: string; name: string; value: string }> = []
      for (const secret of source.secrets) {
        const line = await prompter.line(`${clean(source.name)}, ${clean(secret.name)}${secret.isSet ? ' (there is one; Enter keeps it)' : ''} (it is not shown): `, { isSecret: true })
        if (line === null) return EXIT.interrupted
        if (line.trim()) values.push({ place: secret.place, name: secret.name, value: line.trim() })
      }
      if (values.length) await api.setSetupKeys(workspace, here.folder, source.id, values)
      saved += values.length
    }
  } finally {
    prompter.close()
  }
  output.note(saved ? `${saved} ${saved === 1 ? 'key is' : 'keys are'} saved. ${t(`${W}.waiting.sourceText`)}` : 'Nothing was entered.')
  return EXIT.done
}

/** Somebody who has read what a command or a skill runs while it is read lets it run from now on */
async function allow(here: Here, [name, extra]: string[], { isYes }: Args, output: Output): Promise<ExitCode> {
  const { api, workspace } = await open(here)
  const { switchedOff } = await api.lookAtSetup(workspace, here.folder)
  const wanted = name?.replace(/^\//, '')
  const found = switchedOff.filter((one) => one.name === wanted || one.id === name)
  if (extra !== undefined || found.length !== 1) {
    if (!switchedOff.length) { output.note('Nothing waits to be read.'); return EXIT.done }
    throw new UsageError(`Which one? ${switchedOff.map((one) => `nexgile setup allow ${clean(found.length > 1 ? one.id : one.name)}`).join('\n')}`)
  }
  const [one] = found
  if (!isYes) {
    output.lines([...hardWrapped(clean(one!.path), output.cells, []), ...wordForWord(one!.text, output.cells)])
    if (process.stdin.isTTY !== true || !output.isTerminal) { output.note(`Nothing was changed. nexgile setup allow ${clean(one!.name)} --yes lets them run.`); return EXIT.done }
    const prompter = new Prompter()
    const answer = await prompter.line('Let these commands run? (y, or Enter for no): ')
    prompter.close()
    if (!/^y(?:es)?$/i.test(answer?.trim() ?? '')) { output.note('Nothing was changed.'); return EXIT.done }
  }
  await api.letSetupRun(workspace, here.folder, one!.id, one!.print)
  output.note(`${clean(one!.name)} runs its commands from now on. Each one still asks as before.`)
  return EXIT.done
}
