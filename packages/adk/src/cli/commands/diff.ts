import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import { describeChanges, RISKS, type Change, type Risk, type Standing, type Thing } from '@nexgile/agent-spec/changes'
import { placeIn, type PackageFiles } from '@nexgile/agent-spec/files'
import { unpackPackage } from '@nexgile/agent-spec/release'
import type { Command, Surroundings } from '../command.ts'
import { EXIT, wrongUse } from '../exit.ts'
import { checkFiles, findingsOf, type Checked } from '../findings.ts'
import { checkFolder, openPackage, type PackageFolder } from '../folder.ts'
import { MOST_RELEASE_BYTES, readNamed } from '../named-file.ts'
import { difference } from '../text.ts'

interface Side extends Checked {
  files: PackageFiles
  show(file: string): string
  project?: PackageFolder['project']
}

/** A folder, or an archive of `build` or `sign`. */
async function readSide(word: string, around: Surroundings): Promise<Side> {
  const stat = statSync(resolve(around.cwd, word), { throwIfNoEntry: false })
  if (!stat?.isFile()) {
    const read = await openPackage(word, around)
    return { ...read, ...checkFolder(read) }
  }
  const { bytes, name } = readNamed(word, around, 'an archive', MOST_RELEASE_BYTES)
  const show = (file: string) => (file === '' ? name : `${name}/${file}`)
  const unpacked = unpackPackage(bytes)
  if (!unpacked.ok) return { package: null, open: null, files: new Map(), findings: findingsOf(unpacked.problems, show), hidden: { errors: 0, warnings: 0 }, show }
  return { ...checkFiles(unpacked.files, show), files: unpacked.files, show }
}

const MOST_WORDS = 160
const thingText = ({ what, id, title }: Thing): string => `${what.replaceAll('_', ' ')}${id === undefined ? (title === undefined ? '' : ` "${title}"`) : ` ${id}`}`
const standingText = (at: Standing): string => [at.behind ? `behind ${thingText(at.behind)}` : 'first', ...(at.in ? [`in ${thingText(at.in)}`] : []), ...(at.list ? [`under ${at.list}`] : [])].join(' ')

/** `riskier action.limit changed in book-refund: max "5000.00" -> "8000.00"`, `riskier step added in refund: pay` */
function changeText({ key, kind, risk, id, inside, before, after }: Change): string {
  const things = [...(id === undefined ? [] : [{ says: id, name: id }]), ...inside.map((thing) => ({ says: thingText(thing), name: thing.id ?? thing.title ?? thingText(thing) }))]
  const itself = kind === 'changed' ? '' : (things.pop()?.name ?? '')
  const words =
    kind === 'added' || kind === 'removed' ? itself
    : kind === 'moved' ? `${itself}, ${standingText(before as unknown as Standing)} -> ${standingText(after as unknown as Standing)}`
    : difference(before, after, MOST_WORDS)
  return `${risk} ${key} ${kind}${things.length === 0 ? '' : ` in ${things.map(({ says }) => says).join(', ')}`}${words === '' ? '' : `: ${words}`}`
}

export const diff: Command = {
  name: 'diff',
  summary: 'Say what a change of a package means, and what lets it do more',
  words: '<before> [after]',
  mostWords: 2,
  options: { 'refuse-riskier': { says: 'End with 1 when a change is riskier, or when nobody can say whether it is. For a build server.' } },
  more: 'Each side is the folder of a package or an archive of "build" or "sign". Without [after] it is the package in this folder. Each change\nis a line "file:line:column risk key kind in where: before -> after". The risk is riskier (it may do more, or fewer people look at it),\nunclear, neutral or safer. Comments, spaces and the order of fields are no change.',
  examples: [
    { line: 'nexgile-agents diff refund-1.0.0.release.tar.gz', says: 'What the package in this folder does that release 1.0.0 did not.' },
    { line: 'nexgile-agents diff main/refund branch/refund --refuse-riskier', says: 'On a build server: a person has to look at it when it ends with 1.' },
  ],
  exits: { 0: 'The two were compared.', 1: 'A file of one of them has an error, or a change is riskier and --refuse-riskier is there.', 2: 'Wrong use, or something that does not exist.' },
  async run({ words, switches }, around) {
    if (words[0] === undefined) throw wrongUse('Say with what to compare: nexgile-agents diff <before> [after].')
    const [before, after] = [await readSide(words[0], around), await readSide(words[1] ?? '.', around)]
    // what only the check of the whole package finds says nothing about the difference, and "check" names it
    if (!before.open || !after.open) return { exit: EXIT.problem, json: {}, findings: [...before.findings, ...after.findings].filter(({ severity }) => severity === 'error') }

    const { changes, form } = describeChanges(before.open, after.open)
    const placed = changes.map((change) => {
      const [side, path] = change.path.after ? [after, change.path.after] : [after.files.has(change.file) ? after : before, change.path.before ?? []]
      if (side.project) return { change, ...side.project.lineOf(change.file, path) }
      return { change, file: side.show(change.file), ...placeIn(side.files, { file: change.file, path, code: 'wrong_value' }) }
    })
    placed.sort((a, b) => RISKS.indexOf(a.change.risk) - RISKS.indexOf(b.change.risk))
    const count = (risk: Risk) => changes.filter((change) => change.risk === risk).length
    const refused = switches.has('refuse-riskier') && count('riskier') + count('unclear') > 0
    const [from, to] = [before.open, after.open].map(({ model: { manifest } }) => (manifest ? `${manifest.name} ${manifest.version}` : ''))
    return {
      exit: refused ? EXIT.problem : EXIT.ok,
      json: { changes: placed.map(({ change, ...place }) => ({ ...change, ...place, file: change.file, shown: place.file })), form, counts: Object.fromEntries(RISKS.map((risk) => [risk, count(risk)])) },
      lines: placed.map(({ change, file, line, column }) => `${file}${line === undefined ? '' : `:${line}:${column}`} ${changeText(change)}`),
      notes: [
        `${from} to ${to}: ${changes.length === 0 ? 'nothing means anything else' : RISKS.filter((risk) => count(risk) > 0).map((risk) => `${count(risk)} ${risk}`).join(', ')}.${form.length > 0 ? ` Only the form is different in ${form.length === 1 ? form[0] : `${form.length} files`}.` : ''}`,
        ...(refused ? ['A person has to look at this, because --refuse-riskier is there.'] : []),
      ],
    }
  },
}
