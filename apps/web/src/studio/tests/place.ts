import { startOfMaybe } from '@nexgile/agent-spec/cut'
import { MEASURES, SPANS, type Measure, type Span } from '../trend/values'

/** What the page of a project's tests shows (EVL-4), as it stands in the address: the set of cases that is open, a page of it, and which of its cases. */

/** The lists of a set, in the order of the page: a question comes first. */
export const CASE_LISTS = ['open', 'ready', 'locked', 'left_out'] as const
export type CaseList = (typeof CASE_LISTS)[number]

/** `new`: a new set. `edit`: its title and its owner. `file`: a file with cases. `judges`: who says whether an answer is good (QUA-1). `proposed`: tests from real cases (QUA-3). `report`: one test report (QUA-6). `simulate`: simulated users (QUA-4). `scores`: whether the scores of a step are right (FLW-6). `improve`: what goes wrong most, and a change for it (QUA-5). `saved`: a file that was saved from a set, into the set that is open or as a new one (EVA-6). */
const PAGES = ['new', 'edit', 'file', 'saved', 'judges', 'proposed', 'report', 'simulate', 'scores', 'improve'] as const
/** They belong to no set. */
const WITHOUT_SET: readonly TestsPage[] = ['new', 'judges', 'proposed', 'report', 'simulate', 'scores', 'improve']
export type TestsPage = (typeof PAGES)[number]

export interface TestsPlace {
  set: string | null
  page: TestsPage | null
  list: CaseList | null
  /** The words that are searched among the cases of the set. */
  search: string
  /** The judge of the library that is open: its id, the name of one that comes with the program, `new`, `program` for a new check, or `code` for a new program of one's own (EVA-5). */
  judge: string | null
  /** The file of a judge that only this project has, or of one that is a program. */
  file: string | null
  /** The judges of the project, and not those of the library. */
  isProject: boolean
  /** How bad the findings of its judges are is open to be changed (EVA-2). */
  isSeverity: boolean
  /** The test from a real case that is open. */
  proposal: string | null
  /** The test report that is open (QUA-6). */
  report: string | null
  /** The round of simulated users that is open, and the place of one of its conversations (QUA-4). Null: the newest one, and the one that is read first. */
  round: string | null
  talk: number | null
  /** The group of cases that went wrong in the same way (QUA-5). Null: the largest one. */
  group: string | null
  /** The step whose scores are looked at, with its workflow: both, or neither. */
  workflow: string | null
  step: string | null
  /** What the chart of all reports shows, and how many versions. Null: what the page shows at first, and all versions. */
  measure: Measure | null
  span: Span
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** The name of a judge that comes with the program, and that of a file. */
const NAME = /^[a-z0-9][a-z0-9-]{0,99}$/
const among = <T extends string>(value: string | null, all: readonly T[]): T | null => all.find((one) => one === value) ?? null

const spanWord = (span: Span): string => (span === null ? 'all' : String(span))
const spanOf = (word: string | null): Span => {
  const at = SPANS.findIndex((one) => spanWord(one) === word)
  return at === -1 ? SPANS[0] : SPANS[at]!
}

/** An address that somebody typed or that is old: what it cannot say is left out. */
export function placeOf(search: string): TestsPlace {
  const query = new URLSearchParams(search)
  const set = UUID.test(query.get('set') ?? '') ? query.get('set')!.toLowerCase() : null
  const page = among(query.get('page'), PAGES)
  const isJudges = page === 'judges' && set === null
  const hasTrend = set === null && (page === null || isJudges)
  const named = (key: string): string | null => (isJudges && NAME.test(query.get(key) ?? '') ? query.get(key) : null)
  const judge = named('judge')
  const round = page === 'simulate' && set === null && UUID.test(query.get('round') ?? '') ? query.get('round')!.toLowerCase() : null
  const [workflow, step] = [query.get('workflow') ?? '', query.get('step') ?? '']
  const isOfStep = page === 'scores' && set === null && NAME.test(workflow) && NAME.test(step)
  return {
    set, page: page !== null && (page === 'saved' || WITHOUT_SET.includes(page) === (set === null)) ? page : null, list: set === null ? null : among(query.get('cases'), CASE_LISTS), search: set === null ? '' : (startOfMaybe(query.get('search'), 200) ?? ''),
    judge, file: judge === null ? named('file') : null, isProject: isJudges && query.get('of') === 'project', isSeverity: isJudges && query.get('change') === 'severity',
    proposal: page === 'proposed' && set === null && UUID.test(query.get('proposal') ?? '') ? query.get('proposal')!.toLowerCase() : null,
    report: page === 'report' && set === null && UUID.test(query.get('report') ?? '') ? query.get('report')!.toLowerCase() : null,
    round, talk: round !== null && /^\d{1,3}$/.test(query.get('talk') ?? '') ? Number(query.get('talk')) : null,
    group: page === 'improve' && set === null && UUID.test(query.get('group') ?? '') ? query.get('group')!.toLowerCase() : null,
    workflow: isOfStep ? workflow : null, step: isOfStep ? step : null,
    measure: hasTrend ? among(query.get('trend'), MEASURES) : null, span: hasTrend ? spanOf(query.get('last')) : SPANS[0],
  }
}

/** The query of the address, for `studioProjectPath`. */
export const queryOf = ({ set = null, page = null, list = null, search = '', judge = null, file = null, isProject = false, isSeverity = false, proposal = null, report = null, round = null, talk = null, group = null, workflow = null, step = null, measure = null, span = SPANS[0] }: Partial<TestsPlace>): Record<string, string | null> => ({ set, page, cases: list, search: search.trim() || null, of: isProject ? 'project' : null, change: isSeverity ? 'severity' : null, judge, file, proposal, report, round, talk: talk === null ? null : String(talk), group, workflow, step, trend: measure, last: span === SPANS[0] ? null : spanWord(span) })

/** What the service is asked for. */
export const LIST_QUERY: Readonly<Record<CaseList, { state?: 'open' | 'ready' | 'left_out'; locked?: 'true' | 'false' }>> = {
  open: { state: 'open' }, ready: { state: 'ready', locked: 'false' }, locked: { locked: 'true' }, left_out: { state: 'left_out' },
}

/** The list in which a case stands. A locked question is in two. */
export const listsOf = ({ state, locked }: { state: 'open' | 'ready' | 'left_out'; locked: boolean }): CaseList[] => [...(state === 'ready' && locked ? [] : [state]), ...(locked ? ['locked' as const] : [])]
