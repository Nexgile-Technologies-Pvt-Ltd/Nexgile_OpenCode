import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage, writePackage } from '@nexgile/agent-spec/files'
import { MOST_FOR_ONE, remakeTests, type Remade, withRemade } from '@nexgile/agent-spec/make-tests'
import { filePath, PACKAGE_LIMITS, type AgentPackage, type PackageTest } from '@nexgile/agent-spec/schema'
import type { Command } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { checkFiles, type Checked } from '../findings.ts'
import { openFiles } from '../folder.ts'
import { difference } from '../text.ts'
import { writeWhole } from '../whole-file.ts'

const MOST_WORDS = 200
const pick = ({ findings, hidden }: Checked): Pick<Checked, 'findings' | 'hidden'> => ({ findings, hidden })

/** What happens to one file. */
interface News {
  file: string
  kind: 'changed' | 'removed' | 'new'
  title: string
  /** What was expected, and what is expected now. */
  before?: PackageTest['expect']
  after?: PackageTest['expect']
}

const newsOf = ({ change, remove, add }: Remade): News[] => [
  ...change.map(({ before, after }) => ({ file: filePath('tests', after.id), kind: 'changed' as const, title: after.title, before: before.expect, after: after.expect })),
  ...remove.map(({ test, now }) => ({ file: filePath('tests', test.id), kind: 'removed' as const, title: test.title, before: test.expect, ...(now ? { after: now } : {}) })),
  ...add.map((test) => ({ file: filePath('tests', test.id), kind: 'new' as const, title: test.title, after: test.expect })),
]

/** Not more than a package can hold: then nothing is written, and it says which number fits. */
function assertRoom(files: number, before: number, after: number, { add, change, same, made: all }: Remade): void {
  const most = Math.min(PACKAGE_LIMITS.tests, PACKAGE_LIMITS.files - (files - before))
  if (after <= most) return
  // all but these stay as they are
  const room = most - (after - add.length - change.length - same.length)
  const counts = all.map(({ tests }) => tests.length)
  const madeWith = (number: number) => counts.reduce((sum, count) => sum + Math.min(count, number), 0)
  let fits = 0
  while (madeWith(fits + 1) <= room) fits++
  const fewer = fits > 0 ? `They fit with --most ${fits}. Or name the most important rules and actions with --only.` : 'Name the most important rules and actions with --only.'
  throw new CommandError(EXIT.problem, 'too_many_tests', `The package would have ${after} tests, and there is room for ${most}. Nothing was written. ${fewer}`)
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

export const testsMake: Command = {
  name: 'tests make',
  summary: 'Make tests from the approved rules and limits of a package',
  words: '[folder]',
  options: {
    only: { value: '<entry>', many: true, says: 'Only the tests of this rule or action, such as rule:refund-allowed. Once or several times.' },
    most: { value: '<number>', says: `The most tests for one rule or action. ${MOST_FOR_ONE} without it.` },
    check: { says: 'Write nothing, and end with 1 when something would change. For a build server.' },
  },
  more: 'The tests are at the edges of each rule and each limit: exactly there, a little below and a little above. No model is asked. After a change\nof a rule, run it again: first come the tests that expect something else now. A test by hand is never touched, and neither is a made one\nthat you have changed. Which tests there are is explained in docs/agents/make-tests.md.',
  examples: [
    { line: 'nexgile-agents tests make', says: 'Writes the files below tests/ of the package in this folder.' },
    { line: 'nexgile-agents tests make refund --only rule:refund-allowed', says: 'Only for one rule.' },
    { line: 'nexgile-agents tests make refund --check', says: 'On a build server: 1 when a rule has changed and its tests were not made again.' },
  ],
  exits: { 0: 'The tests are written, or they were right already.', 1: 'A file cannot be read, a rule or an action has an error, a file cannot be written, or --check is there and something would change.', 2: 'Wrong use, or there is no such folder.' },
  async run({ words, options, lists, switches }, around) {
    const most = options.most === undefined ? MOST_FOR_ONE : /^[1-9]\d{0,4}$/.test(options.most) ? Number(options.most) : null
    if (most === null) throw wrongUse('--most takes a whole number from 1 on.')
    const { folder, files, findings: unread, show } = openFiles(words[0], around)
    const read = readPackage(files)
    if (!read.ok || unread.length > 0) return { exit: EXIT.problem, json: {}, ...pick(checkFiles(files, show, unread)) }
    const pkg = read.package.model as AgentPackage
    const known = [...Object.keys(pkg.rules).map((id) => `rule:${id}`), ...Object.keys(pkg.actions).map((id) => `action:${id}`)]
    // the tests of a rule that is gone can be named too
    const made = Object.values(pkg.tests).flatMap(({ made_from: from }) => from?.entry ?? [])
    const missing = lists.only?.find((entry) => !known.includes(entry) && !made.includes(entry))
    if (missing !== undefined) throw wrongUse(`There is no ${missing} in this package.${known.length === 0 ? ' It has no rules and no actions.' : ` There are: ${known.join(', ')}.`}`)

    // only what the tests are made from has to be right: everything else, and old tests that do not fit any more, are for "check"
    const uses = [...Object.values(pkg.rules).map((rule) => ({ entry: `rule:${rule.id}`, file: filePath('rules', rule.id), state: rule.state })), ...Object.values(pkg.actions).map((action) => ({ entry: `action:${action.id}`, file: filePath('actions', action.id), state: action.state }))]
    const sources = new Set(uses.filter(({ entry, state }) => state === 'approved' && (lists.only?.includes(entry) ?? true)).map(({ file }) => show(file)))
    const { findings } = checkFiles(new Map([...files].filter(([path]) => !path.startsWith('tests/'))), show)
    const mistakes = findings.filter(({ file, severity }) => severity === 'error' && sources.has(file))
    if (mistakes.length > 0) return { exit: EXIT.problem, json: {}, findings: mistakes }

    const remade = await remakeTests(pkg, { most, ...(lists.only ? { only: lists.only } : {}) })
    const now = withRemade(pkg, remade)
    assertRoom(files.size, Object.keys(pkg.tests).length, Object.keys(now.tests).length, remade)
    const written = writePackage(now, read.package)
    if (!written.ok) throw new Error('The made tests could not be written as files')
    const after = checkFiles(written.files, show)
    const wrong = after.findings.filter(({ file, severity }) => severity === 'error' && (file === show('') || written.changed.some((path) => show(path) === file)))
    if (wrong.length > 0) return { exit: EXIT.problem, json: {}, findings: wrong }

    const isCheck = switches.has('check')
    if (!isCheck) {
      if (written.changed.length > 0) await writeWhole(written.changed.map((path) => ({ path: join(folder, path), bytes: written.files.get(path)! })), 'replace', (path) => show(path.slice(folder.length + 1)))
      for (const path of written.removed) rmSync(join(folder, path), { force: true })
    }
    const news = newsOf(remade)
    const differs = written.changed.length + written.removed.length > 0
    const old = remade.yours.filter(({ now }) => now !== null)
    return {
      exit: isCheck && differs ? EXIT.problem : EXIT.ok,
      json: {
        written: isCheck ? [] : written.changed.map(show),
        removed: isCheck ? [] : written.removed.map(show),
        news: news.map((one) => ({ ...one, file: show(one.file) })),
        entries: remade.made.map(({ entry, title, tests: all, notes }) => ({ entry, title, tests: all.length, notes })),
        yours: remade.yours.map(({ test, now }) => ({ file: show(filePath('tests', test.id)), title: test.title, ...(now ? { now: now.expect } : {}) })),
        waiting: remade.waiting.map(({ id }) => show(filePath('tests', id))),
      },
      lines: news.map(({ file, kind, title, before, after: now }) => `${show(file)} ${kind} ${title}${before && now ? `: ${difference(before, now, MOST_WORDS)}` : ''}`),
      notes: [
        ...remade.made.flatMap(({ entry, tests: all, notes }) => [`${entry}: ${plural(all.length, 'test')}.`, ...notes.map((note) => `  ${note}`)]),
        ...(remade.waiting.length > 0 ? [`${plural(remade.waiting.length, 'test')} of a rule or an action that is not approved now: left as they are.`] : []),
        ...(remade.yours.length > 0 ? [`${plural(remade.yours.length, 'made test')} changed by hand: left as they are.`] : []),
        ...old.map(({ test, now }) => `  ${show(filePath('tests', test.id))} was made from something that has changed. Today it would be ${difference(test.expect, now!.expect, MOST_WORDS)}`),
        news.length === 0 && !differs ? 'Nothing changes.' : `${(['changed', 'removed', 'new'] as const).map((kind) => `${news.filter((one) => one.kind === kind).length} ${kind}`).join(', ')}.${isCheck ? ' Nothing was written, because --check is there. Run it without --check, and look at what changed.' : ''}`,
      ],
    }
  },
}
