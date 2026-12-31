/** The papers for an assessor, without React (GRD-3, docs/agents/papers-for-an-assessor.md): which lines there are, which of them are still open, and what a person looks for. */
import type { TFunction } from 'i18next'
import { answerOfPoint, findLawSet, type LawSetId, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import { type RuleControlState, RULE_PAPERS_SETS, type RulePapersSet, type StudioControlState, type StudioRulePaper, type StudioRulePapers } from '@nexgile/platform-client'
import { isFound, type PointNow, pointsNow } from '../laws'
import type { Rules } from '../rules'
import { rulesNow, type SetsSeen } from '../use-sets'

export const PARTS = ['plan', 'boundary', 'papers', 'controls', 'report'] as const
export type Part = (typeof PARTS)[number]
/** "Papers.4" is a paper. */
export const partOf = (point: string): Part => PARTS.find((part) => point.toLowerCase().startsWith(`${part}.`)) ?? 'papers'

export interface Line {
  /** As it stands with a file, such as `ism:ISM-0393`. */
  key: string
  /** Undefined: a control that the edition of now does not have. */
  now: PointNow | undefined
  id: string
  title: string
  files: StudioRulePaper[]
  /** Of a control. */
  said: StudioControlState | undefined
  /** Somebody said it for another edition of the standard. */
  isOlder: boolean
}

const linesOf = (t: TFunction, id: LawSetId, rules: Rules, sets: Pick<SetsSeen, 'outside'>, { states, files }: StudioRulePapers, isStandard: boolean): Line[] => {
  const byPoint = Map.groupBy(files.flatMap((file) => file.points.map((point) => ({ point, file }))), ({ point }) => point)
  const filesOf = (key: string) => (byPoint.get(key) ?? []).map(({ file }) => file)
  const said = new Map(isStandard ? states.map((one) => [one.point, one] as const) : [])
  const edition = findLawSet(id).points!.edition
  const points = pointsNow(t, id, rules, rulesNow(id, rules, sets.outside), answerOfPoint)
  const known = new Set(points.map((point) => point.id))
  const line = (point: string, title: string, now: PointNow | undefined): Line => {
    const one = said.get(point)
    return { key: `${id}:${point}`, id: point, title, now, files: filesOf(`${id}:${point}`), said: one, isOlder: one !== undefined && one.edition !== edition }
  }
  return [...points.map((now) => line(now.id, now.title, now)), ...[...said.keys()].filter((point) => !known.has(point)).map((point) => line(point, t('studio.contentRules.papers.goneControl'), undefined))]
}
export interface PapersLines { points: Line[]; controls: Line[] }
/** `rules`: those of the version that is signed, because the archive says how it stands with them. */
export const papersLines = (t: TFunction, set: RulePapersSet, rules: WrittenRules, sets: Pick<SetsSeen, 'outside'>, papers: StudioRulePapers): PapersLines => ({
  points: linesOf(t, set, rules as Rules, sets, papers, false), controls: linesOf(t, RULE_PAPERS_SETS[set], rules as Rules, sets, papers, true),
})

export const FILTERS = ['all', 'open', 'noFile'] as const
export type Filter = (typeof FILTERS)[number]
const DONE: ReadonlySet<PointNow['state']> = new Set<PointNow['state']>(['kept', 'not_ours', null])
/** Of a control nobody has said a state, or for an older edition. Of a point it is not kept. */
export const isOpen = ({ key, now, said, isOlder }: Line, set: RulePapersSet): boolean => (key.startsWith(`${set}:`) ? !DONE.has(now?.state ?? null) : (said?.state ?? 'not_assessed') === 'not_assessed' || isOlder)
export const isShown = (line: Line, set: RulePapersSet, filter: Filter, typed: string): boolean =>
  (filter === 'all' || (filter === 'open' ? isOpen(line, set) : line.files.length === 0)) && isFound(typed, [line.id, line.title, line.said?.reason ?? '', ...line.files.map(({ name }) => name), ...(line.now?.rules ?? []).map(({ title }) => title)])

/** The look of a state. The words beside it say the same. */
export const STATE_LOOKS: Record<RuleControlState, string> = {
  effective: 'bg-success-tint text-success', alternate: 'bg-success-tint text-success', not_applicable: 'bg-fill-selected text-secondary', not_assessed: 'bg-fill-selected text-secondary',
  no_visibility: 'bg-info-tint text-info', ineffective: 'bg-destructive-tint text-destructive', not_implemented: 'bg-destructive-tint text-destructive',
}
export const pointId = (key: string): string => key.slice(key.indexOf(':') + 1)
