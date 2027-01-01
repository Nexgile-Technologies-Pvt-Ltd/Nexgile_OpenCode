/** The words of the library of skills (LIB-2, docs/agents/skills.md), without React: what was found in a skill, where it came from, and why something was refused. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_SKILL_MARKED, type StudioSkillInfo, type StudioSkillNote, type StudioSkillNotice, type StudioSkillOwner, type StudioSkillSource } from '@nexgile/platform-client'
import { formatList, formatNumber, lowerCase } from '../../format'
import { codeOf, detailNumber, detailsOf, detailString, reasonOf, statusOf } from '../../shell/errors'
import { unitProblem, type StudioProblem } from '../studio-errors'
import { textProblem } from '../texts/text-words'

export type NoticeCode = StudioSkillNotice['code']

// ── what a look has found ────────────────────────────────────────────────────

const NOTICES: Readonly<Record<NoticeCode, string>> = {
  secret: 'studio.skills.notice.secret', address: 'studio.skills.notice.address', unseen_sign: 'studio.skills.notice.unseenSign', unseen_text: 'studio.skills.notice.unseenText', coded: 'studio.skills.notice.coded',
  wrong_order: 'studio.skills.notice.wrongOrder', wants_all: 'studio.skills.notice.wantsAll', program_elsewhere: 'studio.skills.notice.programElsewhere', other_kind: 'studio.skills.notice.otherKind', macro: 'studio.skills.notice.macro',
  not_for_the_box: 'studio.skills.notice.notForTheBox', not_in_the_box: 'studio.skills.notice.notInTheBox', needs_network: 'studio.skills.notice.needsNetwork', unreadable_program: 'studio.skills.notice.unreadableProgram',
  gives_no_tools: 'studio.skills.notice.givesNoTools', file_missing: 'studio.skills.notice.fileMissing',
  no_licence: 'studio.skills.notice.noLicence', licence_forbids: 'studio.skills.notice.licenceForbids', licence_unknown: 'studio.skills.notice.licenceUnknown', commit_elsewhere: 'studio.skills.notice.commitElsewhere',
}
/** These notices say something about one name, so the same kind with another name is a line of its own. */
const NAMES_SOMETHING: ReadonlySet<NoticeCode> = new Set(['other_kind', 'not_in_the_box', 'needs_network', 'file_missing'])
const MARKED: ReadonlySet<string> = new Set(STUDIO_SKILL_MARKED)

export interface NoticeGroup {
  code: NoticeCode
  what: string | undefined
  /** Nobody can approve the version without having seen it. */
  isMarked: boolean
  /** Each place once, in the order of the look. */
  places: ReadonlyArray<{ file: string; line: number | undefined }>
}

/** One line for each kind of thing, with all its places: what a person has to have seen stands first. */
export function noticeGroups(notices: readonly StudioSkillNotice[]): NoticeGroup[] {
  const groups = new Map<string, NoticeGroup & { places: Array<{ file: string; line: number | undefined }> }>()
  for (const { code, file, line, what } of notices) {
    const key = NAMES_SOMETHING.has(code) ? `${code} ${what}` : code
    const group = groups.get(key) ?? { code, what, isMarked: MARKED.has(code), places: [] }
    groups.set(key, group)
    if (!group.places.some((one) => one.file === file && one.line === line)) group.places.push({ file, line })
  }
  return [...groups.values()].sort((one, other) => Number(other.isMarked) - Number(one.isMarked))
}
/** A licence can have no name. */
const NOTICES_NO_NAME: Readonly<Partial<Record<NoticeCode, string>>> = { licence_forbids: 'studio.skills.notice.licenceForbidsNoName', licence_unknown: 'studio.skills.notice.licenceUnknownNoName' }
export const noticeWords = (t: TFunction, { code, what = '' }: Pick<NoticeGroup, 'code' | 'what'>): string => t((what === '' ? NOTICES_NO_NAME[code] : undefined) ?? NOTICES[code], { what: written(what) })
/** The kinds that an approval has to name. */
export const markedCodes = (notices: readonly StudioSkillNotice[]): NoticeCode[] => [...new Set(notices.map(({ code }) => code))].filter((code) => MARKED.has(code))

const NOTES: Readonly<Record<StudioSkillNote['code'], string>> = {
  field_left: 'studio.skills.note.fieldLeft', field_written: 'studio.skills.note.fieldWritten', head_written: 'studio.skills.note.headWritten', renamed: 'studio.skills.note.renamed', link_left: 'studio.skills.note.linkLeft', inner_skill: 'studio.skills.note.innerSkill',
}
/** What is different from the folder as it came. */
export const noteWords = (t: TFunction, note: StudioSkillNote): string => {
  const { code, ...values } = note
  return t(NOTES[code], Object.fromEntries(Object.entries(values).map(([name, value]) => [name, written(value)])))
}

// ── what a skill is ──────────────────────────────────────────────────────────

/** An account can have no name. */
export const ownerName = (t: TFunction, owner: StudioSkillOwner | null): string =>
  owner === null ? t('studio.skills.owner.nobody') : 'role' in owner ? written(owner.role) : owner.person.name || t('studio.changes.maker.nobody')

/** "4 files, 1 program", or "text only". */
export function holds(t: TFunction, { files, programs }: Pick<StudioSkillInfo, 'files' | 'programs'>): string {
  if (files <= 1) return t('studio.skills.holds.text')
  const parts = [t('studio.skills.holds.files', { count: files, number: formatNumber(files) }), ...(programs > 0 ? [t('studio.skills.holds.programs', { count: programs, number: formatNumber(programs) })] : [])]
  return formatList(parts)
}

/** "refund-letters" is called "Refund letters" until somebody gives it another title. */
export const titleFrom = (name: string): string => {
  const words = name.replaceAll('-', ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The mark in the list, for one that somebody else has to look at. */
export const SOURCE_MARKS = { zip: 'studio.skills.source.zip', git: 'studio.skills.source.git', ready: 'studio.skills.source.ready' } as const satisfies Record<Exclude<StudioSkillInfo['source'], 'hand'>, string>

export function sourceWords(t: TFunction, source: StudioSkillSource): string {
  if (source.kind === 'hand') return t('studio.skills.source.hand')
  if (source.kind === 'zip') return t('studio.skills.source.zipNamed', { name: written(source.name) })
  if (source.kind === 'ready') return t(source.language === 'de' ? 'studio.skills.source.readyDe' : 'studio.skills.source.readyEn', { id: source.id, version: source.version })
  const values = { repository: written(source.repository), commit: source.commit.slice(0, 7), folder: written(source.folder) }
  return t(source.folder === '' ? 'studio.skills.source.gitAll' : 'studio.skills.source.gitFolder', values)
}

/** Every word must be there: in the title, the name, the sentence or the name of who answers for it. */
export function fits(words: string, { title, name, description, owner }: StudioSkillInfo): boolean {
  const plain = (text: string) => lowerCase(text.normalize('NFKC'))
  const all = plain([title, name, description, owner === null ? '' : 'role' in owner ? owner.role : owner.person.name].join(' '))
  return plain(words).split(/\s+/).every((word) => all.includes(word))
}

// ── why something was refused ────────────────────────────────────────────────

export interface SkillMistake {
  file: string
  message: string
  line?: number
}
export interface SkillProblem extends StudioProblem {
  isRefusal?: true
  /** What is wrong with the files that came, as the check says it. */
  mistakes?: readonly SkillMistake[]
  /** Mistakes that the answer had no room for. */
  more?: number
}

const REASONS: Readonly<Record<string, string>> = {
  newer_version: 'studio.skills.refused.newerVersion', decided: 'studio.skills.refused.decided', own_work: 'studio.skills.refused.ownWork', not_seen: 'studio.skills.refused.notSeen',
  no_ref: 'studio.skills.refused.noRef', no_skill: 'studio.skills.refused.noSkill', repository_removed: 'studio.skills.refused.repositoryRemoved', provider_not_supported: 'studio.skills.refused.otherHost', no_member: 'studio.skills.refused.noMember',
  not_approved: 'studio.skills.refused.notApproved', not_shared: 'studio.skills.refused.notShared',
  // from an address (BLD-7)
  no_address: 'studio.skills.refused.noAddress', password: 'studio.skills.refused.password', no_repository: 'studio.skills.refused.noRepository', other_page: 'studio.skills.refused.otherPage',
  own_network: 'studio.skills.refused.ownNetwork', not_open: 'studio.skills.refused.notOpen', address_busy: 'studio.skills.refused.addressBusy', address_away: 'studio.skills.refused.addressAway',
  repository_too_large: 'studio.skills.refused.repositoryTooLarge', no_git: 'studio.skills.refused.noGit', no_branch: 'studio.skills.refused.noBranch', other_commit: 'studio.skills.refused.otherCommit',
  too_much_at_once: 'studio.skills.refused.tooMuchAtOnce', addresses_off: 'studio.skills.refused.addressesOff', address_not_allowed: 'studio.skills.refused.addressNotAllowed',
  one_skill_twice: 'studio.skills.refused.oneSkillTwice', no_source: 'studio.skills.refused.noSource', no_newer: 'studio.skills.refused.noNewer', newer_source: 'studio.skills.refused.newerSource',
  own_changes: 'studio.skills.refused.ownChanges', not_moved: 'studio.skills.refused.notMoved',
  // the ready skills (BLD-6)
  no_ready_skill: 'studio.skills.refused.noReadySkill', newer_ready: 'studio.skills.refused.newerReady', no_copy: 'studio.skills.refused.noCopy', comes_from_elsewhere: 'studio.skills.refused.comesFromElsewhere',
}
const LIMITS: Readonly<Record<string, string>> = { studio_texts: 'studio.skills.refused.tooMany', studio_text_versions: 'studio.skills.refused.tooManyVersions', studio_proposed_texts: 'studio.skills.refused.tooManyProposed' }

function mistakesIn(error: unknown): SkillMistake[] {
  const { mistakes } = detailsOf(error) as { mistakes?: unknown }
  return Array.isArray(mistakes) ? mistakes.filter((one): one is SkillMistake => typeof one === 'object' && one !== null && typeof (one as SkillMistake).file === 'string' && typeof (one as SkillMistake).message === 'string') : []
}

export function skillProblem(t: TFunction | null, error: unknown): SkillProblem {
  const refused = (key: string, more: Partial<SkillProblem> = {}): SkillProblem => ({ key, ...more, isRefusal: true })
  const reason = reasonOf(error) ?? ''
  const mistakes = mistakesIn(error)
  if (reason === 'skill') return refused('studio.skills.refused.mistakes', { mistakes, more: Math.max(0, (detailNumber(error, 'total') ?? mistakes.length) - mistakes.length) })
  if (reason === 'name_taken') return refused('studio.skills.refused.nameTaken', { values: { name: detailString(error, 'name') ?? '' } })
  if (reason === 'name_twice') return refused('studio.skills.refused.nameTwice', { values: { name: detailString(error, 'name') ?? '' } })
  if (REASONS[reason]) return refused(REASONS[reason])
  const limit = detailString(error, 'limit') ?? ''
  if (codeOf(error) === 'limit_reached' && limit === 'studio_skill_bytes') return refused('studio.skills.refused.noRoom', { values: { size: `${(detailNumber(error, 'max') ?? 0) / 1024 ** 3} GB` } })
  if (codeOf(error) === 'limit_reached' && LIMITS[limit]) return refused(LIMITS[limit], { values: { max: formatNumber(detailNumber(error, 'max') ?? 0) } })
  const ofUnit = unitProblem(error)
  if (ofUnit) return refused(ofUnit.key)
  if (statusOf(error) === 413) return refused('studio.skills.refused.tooLarge')
  if (codeOf(error) === 'validation_failed') return refused('studio.skills.refused.strange')
  if (codeOf(error) === 'not_found' || statusOf(error) === 404) return refused('studio.skills.refused.gone')
  return textProblem(t, error)
}

/** The same for a ready skill in a project (BLD-6), where "a newer version" and "the name is taken" speak of the project. */
export function inProjectProblem(t: TFunction | null, error: unknown): SkillProblem {
  const reason = reasonOf(error) ?? ''
  if (reason === 'name_taken') return { key: 'studio.skills.ready.refused.nameTaken', values: { name: detailString(error, 'name') ?? '' }, isRefusal: true }
  if (['newer_version', 'no_agent', 'broken_agent'].includes(reason) || codeOf(error) === 'limit_reached') return textProblem(t, error)
  return skillProblem(t, error)
}
