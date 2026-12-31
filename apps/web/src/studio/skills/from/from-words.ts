/** The words of skills from a Git address (BLD-7, docs/agents/skills.md), without React: what stands there, whether somebody may use it, and what became of the place. */
import type { TFunction } from 'i18next'
import { SKILL_TEXT } from '@nexgile/agent-spec/skills'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioSkillFollows, StudioSkillInfo, StudioSkillLicence, StudioSkillNotice, StudioSkillRef, StudioSourceProblem } from '@nexgile/platform-client'
import { formatDate, formatLongDay, formatNumber } from '../../../format'
import { serverNow } from '../../../server-clock'
import type { BadgeLook } from '../parts'
import { markedCodes, type NoticeCode } from '../skill-words'

const DAY_MS = 86_400_000
/** "since today", "since 28 December". */
export function sinceWords(t: TFunction, at: string, now = serverNow()): string {
  const day = formatDate(at)
  if (day === formatDate(now)) return t('studio.skills.from.since.today')
  if (day === formatDate(now - DAY_MS)) return t('studio.skills.from.since.yesterday')
  return t('studio.skills.from.since.day', { day: formatLongDay(at, new Date(now).toISOString().slice(0, 10)) })
}

export const shortCommit = (commit: string): string => commit.slice(0, 7)

const REFS: Readonly<Record<StudioSkillRef['kind'], string>> = { default: 'studio.skills.from.ref.defaultNamed', branch: 'studio.skills.from.ref.branch', tag: 'studio.skills.from.ref.tag', commit: 'studio.skills.from.ref.commit' }
/** "branch main" */
export const refWords = (t: TFunction, { kind, name }: StudioSkillRef): string =>
  name === null ? t('studio.skills.from.ref.default') : t(REFS[kind], { name: kind === 'commit' ? shortCommit(name) : written(name) })

// ── whether a company may use it ─────────────────────────────────────────────

const LICENCES: Readonly<Record<StudioSkillLicence['kind'], { look: BadgeLook | null; word: string | null }>> = {
  free: { look: null, word: null },
  conditions: { look: null, word: 'studio.skills.from.licence.conditions' },
  forbids: { look: 'bad', word: 'studio.skills.from.licence.forbids' },
  unknown: { look: 'old', word: 'studio.skills.from.licence.unknown' },
  none: { look: 'old', word: 'studio.skills.from.licence.none' },
}
/** `name` and `word` stand side by side: "GPL-3.0", "with conditions". One of them can be missing. */
export function licenceWords(t: TFunction, licence: StudioSkillLicence): { name: string; word: string | null; look: BadgeLook | null } {
  const { look, word } = LICENCES[licence.kind]
  return { name: written(licence.name), word: word && t(word), look }
}
/** "MIT", "none", "one without a name" */
export const licenceName = (t: TFunction, { kind, name }: StudioSkillLicence): string => (kind === 'none' ? t('studio.skills.from.licence.none') : name === '' ? t('studio.skills.from.licence.noName') : written(name))

// ── what the look has found ──────────────────────────────────────────────────

/** What weighs most stands first, because the table has room for one. The licence has a column of its own, and the commit a sentence above the table. */
const WHAT: ReadonlyArray<readonly [code: NoticeCode, word: string]> = [
  ['wrong_order', 'studio.skills.from.what.wrongOrder'], ['unseen_text', 'studio.skills.from.what.unseenText'], ['unseen_sign', 'studio.skills.from.what.unseenSign'], ['coded', 'studio.skills.from.what.coded'],
  ['secret', 'studio.skills.from.what.secret'], ['wants_all', 'studio.skills.from.what.wantsAll'], ['macro', 'studio.skills.from.what.macro'], ['program_elsewhere', 'studio.skills.from.what.programElsewhere'],
  ['other_kind', 'studio.skills.from.what.otherKind'], ['address', 'studio.skills.from.what.address'],
]
/** What a person has to have seen of it, beside its licence and its commit. */
export function checkWords(t: TFunction, notices: readonly StudioSkillNotice[], cannot: boolean): { look: BadgeLook; words: string; more: string | null } {
  if (cannot) return { look: 'bad', words: t('studio.skills.from.check.cannot'), more: null }
  const codes = new Set(markedCodes(notices))
  const here = WHAT.filter(([code]) => codes.has(code))
  const [first] = here
  if (!first) return { look: 'good', words: t('studio.skills.from.check.clean'), more: null }
  const { file, line } = notices.find(({ code }) => code === first[0])!
  const words = file === SKILL_TEXT && line !== undefined ? t('studio.skills.from.check.line', { what: t(first[1]), line: formatNumber(line) }) : t('studio.skills.from.check.file', { what: t(first[1]), file: written(file) })
  return { look: 'bad', words, more: here.length > 1 ? t('studio.skills.from.check.more', { count: here.length - 1, number: formatNumber(here.length - 1) }) : null }
}

// ── what became of the place ─────────────────────────────────────────────────

const PROBLEMS: Readonly<Record<StudioSourceProblem, string>> = {
  away: 'studio.skills.from.problem.away', busy: 'studio.skills.from.problem.busy', gone: 'studio.skills.from.problem.gone', renamed: 'studio.skills.from.problem.renamed', other_owner: 'studio.skills.from.problem.otherOwner',
  other_history: 'studio.skills.from.problem.otherHistory', no_ref: 'studio.skills.from.problem.noRef', no_folder: 'studio.skills.from.problem.noFolder', tag_moved: 'studio.skills.from.problem.tagMoved',
  not_allowed: 'studio.skills.from.problem.notAllowed', not_connected: 'studio.skills.from.problem.notConnected', unreadable: 'studio.skills.from.problem.unreadable',
}
/** The address without its beginning: `github.com/acme/skills`. */
export const placeName = (address: string): string => written(address.replace(/^https?:\/\//, ''))
export function problemWords(t: TFunction, { problem, ref }: StudioSkillFollows): string {
  const { code, since, to } = problem!
  return t(PROBLEMS[code], { since: sinceWords(t, since), to: placeName(to ?? ''), ref: refWords(t, ref) })
}
/** These end by themselves, so nobody has to do something. */
export const isPassing = (code: StudioSourceProblem): boolean => code === 'away' || code === 'busy'

/** What the list of the library says about the place of a skill. Null: nothing that a person has to look at. */
export function sourceMark({ follows }: Pick<StudioSkillInfo, 'follows'>): { is: 'newer' | 'changed' | 'gone'; word: string } | null {
  if (!follows) return null
  if (follows.newer) return { is: 'newer', word: 'studio.skills.from.newer.badge' }
  const code = follows.problem?.code
  if (code === undefined || isPassing(code)) return null
  return code === 'gone' || code === 'no_ref' || code === 'no_folder' || code === 'not_connected' ? { is: 'gone', word: 'studio.skills.from.source.isGone' } : { is: 'changed', word: 'studio.skills.from.source.changed' }
}

const LINES = { none: 'studio.skills.from.newer.linesNone', apart: 'studio.skills.from.newer.linesNone', against: 'studio.skills.from.newer.linesSome' } as const
/** "6 lines differ, none of yours." */
export function differenceWords(t: TFunction, { files, lines, own }: Pick<NonNullable<StudioSkillFollows['newer']>, 'files' | 'lines' | 'own'>): string {
  if (lines === 0) return t('studio.skills.from.newer.files', { count: files, number: formatNumber(files) })
  return t(own === null ? 'studio.skills.from.newer.lines' : LINES[own], { count: lines, number: formatNumber(lines) })
}
