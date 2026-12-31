/**
 * WHL-5: lines of the report that ask the same stand in it once (docs/specs/recovery-runs.md#the-report). Two pages about the same thing have a flag
 * each, and the tree named it before either was written: that is one decision for a person.
 *
 * - Which lines ask the same is said by the agent that weighs them (report-weigh.ts), and a person takes a line out again (`apart`, report-decide.ts).
 *   It is kept as `same_as` of their rows; nothing here is stored.
 * - One of them stands in the list, the others beside it (`main`, `others`). The first is one that still waits for somebody, and before the others one that
 *   is decided at its own sentence, because there the text changes with the decision.
 * - What is decided of one of them holds for those that are decided in the report and nowhere else. A sentence of another page keeps its own flag: somebody
 *   has to look at that sentence, so the line waits until they did.
 */
import type { RecoveryReportState } from '@nexgile/platform-client'
import type { ReportLine } from './report.ts'

export const stateOf = (line: Pick<ReportLine, 'decided' | 'asked'>): RecoveryReportState => (line.decided ? 'decided' : line.asked ? 'asked' : 'open')

const RANK = { open: 0, asked: 1, decided: 2 } as const
/** Where a decision changes the text at once, first. */
const DOES = { flag: 0, waiting: 0, rules: 1, features: 2, decide: 3 } as const

type Together = Omit<ReportLine, 'main' | 'others' | 'isDerived'>

/** Which of these are one, by the place in `lines`. */
function groups(lines: readonly Together[]): number[][] {
  const at = new Map(lines.map((l, i) => [l.same, i]))
  const root = lines.map((_, i) => i)
  const find = (i: number): number => {
    let r = i
    while (root[r] !== r) r = root[r]!
    return r
  }
  lines.forEach((l, i) => {
    const other = l.row?.sameAs ? at.get(l.row.sameAs) : undefined
    if (other !== undefined && other !== i) root[find(i)] = find(other)
  })
  const out = new Map<number, number[]>()
  lines.forEach((_, i) => out.set(find(i), [...(out.get(find(i)) ?? []), i]))
  return [...out.values()]
}

const when = (l: Pick<ReportLine, 'decided' | 'asked'>): string => l.decided?.at ?? l.asked?.at.toISOString() ?? ''

function one(own: readonly Together[]): ReportLine[] {
  if (own.length === 1) return [{ ...own[0]!, main: null, others: [], isDerived: false }]
  const last = (state: RecoveryReportState) => own.filter((l) => stateOf(l) === state).sort((a, b) => when(b).localeCompare(when(a)))[0]
  const [decided, asked] = [last('decided'), last('asked')]
  const all = own.map((l): ReportLine => {
    const from = l.does === 'decide' && !l.decided ? (decided ?? (l.asked ? undefined : asked)) : undefined
    return { ...l, ...(from ? { decided: from.decided, asked: from.decided ? null : from.asked } : {}), main: null, others: [], isDerived: from !== undefined }
  })
  const [main, ...others] = all.sort((a, b) => RANK[stateOf(a)] - RANK[stateOf(b)] || Number(a.isDerived) - Number(b.isDerived) || DOES[a.does] - DOES[b.does] || b.weight.score - a.weight.score || a.same.localeCompare(b.same)) as [ReportLine, ...ReportLine[]]
  // it is as costly as the most costly of them, but for one that a person put somewhere
  const heaviest = all.reduce((a, b) => (b.weight.score > a.weight.score ? b : a))
  if (!main.row?.isMoved) main.weight = { score: heaviest.weight.score, costs: main.weight.reason ? main.weight.costs : heaviest.weight.costs, reason: main.weight.reason ?? heaviest.weight.reason }
  // a decision about it is about the pages of all of them; one that is decided at its sentence is about that page only
  if (main.does === 'decide') main.documents = [...new Set(all.flatMap((l) => l.documents))]
  main.isNew = all.every((l) => l.isNew)
  main.others = others
  for (const l of others) l.main = main
  return [main, ...others]
}

/** Every line, those that ask the same with the one that stands for them. */
export const together = (lines: readonly Together[]): ReportLine[] => groups(lines).flatMap((own) => one(own.map((i) => lines[i]!)))

/** The lines that stand in the list; the others are in no number. */
export const standing = (lines: readonly ReportLine[]): ReportLine[] => lines.filter((l) => l.main === null)

/**
 * What has to be written so that `line` asks something of its own, and the others stay together. A row that points at itself was taken apart by a person:
 * the agent joins it to nothing any more (`writeWeights` keeps what stands there).
 */
export function apart(line: ReportLine): Array<{ line: ReportLine; sameAs: string }> {
  const main = line.main ?? line
  const rest = [main, ...main.others].filter((l) => l !== line)
  // whatever they pointed at, `line` perhaps, now they all point at one of them
  const root = rest[0]?.same
  return [{ line, sameAs: line.same }, ...rest.filter((l) => l.row?.sameAs !== root).map((l) => ({ line: l, sameAs: root! }))]
}
