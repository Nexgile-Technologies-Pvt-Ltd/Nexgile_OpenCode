import { describeChanges, RISKS, type Change, type Standing, type Thing } from '@nexgile/agent-spec/changes'
import { placesOfAll } from '@nexgile/agent-spec/files'
import type { Command } from '../command.ts'
import { EXIT, wrongUse } from '../exit.ts'
import { readSide } from '../side.ts'
import { difference } from '../text.ts'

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

    const { changes, total, form } = describeChanges(before.open, after.open)
    const spots = changes.map((change) => {
      const [side, path] = change.path.after ? [after, change.path.after] : [after.files.has(change.file) ? after : before, change.path.before ?? []]
      return { change, side, file: change.file, path, code: 'wrong_value' as const }
    })
    const lines = new Map([before, after].flatMap((side) => {
      const mine = side.project ? [] : spots.filter((spot) => spot.side === side)
      return placesOfAll(side.files, mine).map((line, index) => [mine[index]!, line] as const)
    }))
    const placed = spots.map((spot) => {
      const { change, side, file, path } = spot
      return side.project ? { change, ...side.project.lineOf(file, path) } : { change, file: side.show(file), ...lines.get(spot) }
    })
    placed.sort((a, b) => RISKS.indexOf(a.change.risk) - RISKS.indexOf(b.change.risk))
    const refused = switches.has('refuse-riskier') && total.riskier + total.unclear > 0
    const more = RISKS.reduce((sum, risk) => sum + total[risk], 0) - changes.length
    const anew = changes.some(({ kind, risk }) => kind === 'renamed' && risk === 'unclear')
    const [from, to] = [before.open, after.open].map(({ model: { manifest } }) => (manifest ? `${manifest.name} ${manifest.version}` : ''))
    return {
      exit: refused ? EXIT.problem : EXIT.ok,
      json: { changes: placed.map(({ change, ...place }) => ({ ...change, ...place, file: change.file, shown: place.file })), form, counts: total },
      lines: placed.map(({ change, file, line, column }) => `${file}${line === undefined ? '' : `:${line}:${column}`} ${changeText(change)}`),
      notes: [
        `${from} to ${to}: ${changes.length === 0 ? 'nothing means anything else' : RISKS.filter((risk) => total[risk] > 0).map((risk) => `${total[risk]} ${risk}`).join(', ')}.${form.length > 0 ? ` Only the form is different in ${form.length === 1 ? form[0] : `${form.length} files`}.` : ''}`,
        ...(more > 0 ? [`${more} more changes are counted here and have no line of their own.`] : []),
        ...(anew ? ['An action, an agent or a workflow with another name is a new one for the Runtime: what was done under the old name counts no more, limits begin anew, and a stop for the old name does not hold.'] : []),
        ...(refused ? ['A person has to look at this, because --refuse-riskier is there.'] : []),
      ],
    }
  },
}
