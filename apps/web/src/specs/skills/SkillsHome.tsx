/**
 * LRN-2: the skills of a project (docs/specs/skills.md#how-often-a-skill-is-used), one line for each: what it does, how often
 * it was used this month, how people rated it, whether the project changed its copy, and everything that can be done with it. Above them the
 * three that are used most, and one that nobody uses though the project has work for it.
 *
 * Without the numbers the list is there all the same. The search, the order and the filters stand in the address.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ExternalLink, GitMerge, Library, Pencil, Plus, Puzzle, RefreshCw, Share2, ThumbsDown, ThumbsUp, Trash2, Upload } from 'lucide-react'
import { MAX_SKILLS_PER_PROJECT, type SkillSummary, type SkillUseList, type SkillUseRow, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate, formatList, formatNumber } from '../../format'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ListSearch } from '../components/ListSearch'
import type { RowAction, RowWords } from '../components/ListRow'
import { PageBar } from '../components/PageBar'
import { useKeptRoom } from '../components/kept-room'
import { ShellLink, SkeletonRows } from '../components/parts'
import { RowList } from '../components/RowList'
import { keepSheet } from '../components/sheet-address'
import { SPECS_FILTER_SELECT, SPECS_LABEL, SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import { useSearchAndAgent } from '../components/useSearchAndAgent'
import { useClosedAlert } from '../editor/closed-alerts'
import { NothingFound } from '../help/NothingFound'
import { PlaceEmpty } from '../help/PlaceEmpty'
import { librarySkillPath, skillPath, skillsLibraryPath, skillsPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { isLibraryCopy, SKILL_ISSUE_KEYS, SKILL_RULE_KEYS } from './skills-model'
import { AREA_ICONS } from './area-icons'
import { isBegun, isLeft, isYoung, SKILL_AREA_KEYS, SKILL_FILTERS, SKILL_ORDERS, areaOf, shownSkills, skillsQuery, skillsShownOf, usedInYear, usedMost, usedNow, usesBySkill, type SkillArea, type SkillFilter, type SkillOrder, type SkillsShown } from './skill-list'
import { UsedMost } from './UsedMost'
import type { SkillUsesState } from './use-skill-uses'

const ORDER_KEYS: Record<SkillOrder, string> = {
  area: 'specs.skills.home.order.area',
  used: 'specs.skills.home.order.used',
  newest: 'specs.skills.home.order.newest',
  rated: 'specs.skills.home.order.rated',
}
const FILTER_KEYS: Record<SkillFilter, string> = {
  unused: 'specs.skills.home.filter.unused',
  changed: 'specs.skills.home.filter.changed',
  update: 'specs.skills.home.filter.update',
}
const FACT_KEYS: Record<NonNullable<SkillUseList['suggestion']>['fact'], string> = {
  linked_pages: 'specs.skills.home.suggest.linkedPages',
  specs_without_tests: 'specs.skills.home.suggest.specsWithoutTests',
  new_feedback: 'specs.skills.home.suggest.newFeedback',
  open_themes: 'specs.skills.home.suggest.openThemes',
  open_items: 'specs.skills.home.suggest.openItems',
  items_without_phase: 'specs.skills.home.suggest.itemsWithoutPhase',
}
/** They mean nothing without the numbers. */
const NEEDS_NUMBERS: ReadonlySet<string> = new Set<SkillOrder | SkillFilter>(['used', 'rated', 'unused'])

const CHIP = 'inline-flex w-fit items-center rounded-md border border-transparent px-1.5 py-0.5 text-label-sm font-medium'

/** What can be done with a skill, and with all of them. What this person may not do is missing. */
export interface SkillDeeds {
  onNew?: (() => void) | undefined
  onUpload?: (() => void) | undefined
  onAddBuiltin?: (() => void) | undefined
  onAddFromLibrary?: (() => void) | undefined
  onRename?: ((skill: SkillSummary) => void) | undefined
  onDelete?: ((skill: SkillSummary) => void) | undefined
  onPublish?: ((skill: SkillSummary) => void) | undefined
  onUpdate?: ((skill: SkillSummary) => void) | undefined
  onMerge?: ((skill: SkillSummary) => void) | undefined
  /** At once; a refusal is said in the row. */
  onKeep?: ((skill: SkillSummary) => Promise<void>) | undefined
}

/** `items` is null until they are read. */
export function SkillsBar({ org, project, items, deeds }: { org: CurrentOrg; project: SpecProjectDetail; items: readonly SkillSummary[] | null; deeds: SkillDeeds }) {
  const { t } = useTranslation()
  const [search, agent] = useSearchAndAgent(org, project)
  const heading = usePageHeadingFocus()
  const { onNew, onUpload, onAddBuiltin, onAddFromLibrary } = deeds
  const count = items?.length ?? 0
  const full = count >= MAX_SKILLS_PER_PROJECT ? { notNow: t('specs.skills.page.full', { max: MAX_SKILLS_PER_PROJECT }) } : {}
  // HLP-3: who has no skill of the team's own reads here what one is, where it takes no line from the list
  const fact = items && (isBegun(items) ? t('specs.skills.home.fact', { count, shown: formatNumber(count), max: formatNumber(MAX_SKILLS_PER_PROJECT) }) : count > 0 ? t('specs.help.empty.skills.sentence') : null)
  return (
    <PageBar
      title={t('specs.skills.page.title')}
      headingRef={heading}
      fact={fact}
      actions={[agent, onNew && { id: 'new', label: t('specs.skills.page.newSkill'), icon: Plus, primary: count > 0, onSelect: onNew, data: { 'data-new-skill': '' }, ...full }]}
      menu={[
        {
          id: 'add',
          label: t('specs.skills.home.add'),
          entries: [
            onUpload && { id: 'upload', label: t('specs.skills.page.upload'), icon: Upload, onSelect: onUpload, data: { 'data-upload-skills-open': '' }, ...full },
            onAddBuiltin && { id: 'builtin', label: t('specs.skills.page.addBuiltin'), icon: Puzzle, onSelect: onAddBuiltin, data: { 'data-add-builtin-open': '' }, ...full },
            onAddFromLibrary && { id: 'library', label: t('specs.skills.page.addFromLibrary'), icon: Library, onSelect: onAddFromLibrary, data: { 'data-add-library-open': '' }, ...full },
          ],
        },
        { id: 'goTo', entries: [search, onAddFromLibrary && { id: 'openLibrary', label: t('specs.skills.page.addLibraryBrowse'), icon: ExternalLink, href: skillsLibraryPath(org.slug, 'specs_agent') }] },
      ]}
    />
  )
}

export interface SkillsBodyProps {
  org: Pick<CurrentOrg, 'slug'>
  project: Pick<SpecProjectDetail, 'id' | 'key'>
  items: readonly SkillSummary[]
  numbers: SkillUsesState
  onReadNumbers(): void
  shown: SkillsShown
  onShow(next: Partial<SkillsShown>): void
  deeds: SkillDeeds
  keepProblemOf(error: unknown): SpecsProblem
  /** What stands between the head of the list and the rows, such as what an action came to. */
  said?: ReactNode
}

export function SkillsHome({ org, project, items, numbers, onReadNumbers, shown, onShow, deeds, keepProblemOf, said }: SkillsBodyProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const uses = usesBySkill(numbers.uses)
  const isOff = (what: string) => numbers.status === 'error' && NEEDS_NUMBERS.has(what)
  // An address that asks for numbers which are not there shows the list as it is without them
  const now: SkillsShown = numbers.status === 'error' ? { words: shown.words, order: isOff(shown.order) ? 'area' : shown.order, only: shown.only.filter((f) => !isOff(f)) } : shown
  // What the address asks for is not known yet: neither "nothing fits" nor another order in the meantime
  const isReading = numbers.status === 'loading' && [shown.order, ...shown.only].some((what) => NEEDS_NUMBERS.has(what))
  const groups = isReading ? [] : shownSkills(items, now, uses)
  const found = groups.reduce((sum, group) => sum + group.skills.length, 0)
  const leftBy = (filter: SkillFilter) => items.filter((skill) => isLeft(skill, filter, uses)).length
  /** It leaves some of the skills and not all: a filter that changes nothing, or finds nothing, is only one more button above the list. */
  const parts = (filter: SkillFilter) => leftBy(filter) > 0 && leftBy(filter) < items.length
  const filters = SKILL_FILTERS.filter((filter) => now.only.includes(filter) || (!isOff(filter) && parts(filter)))
  const tools = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  useKeptRoom(head, `skillsHead:${project.id}`, numbers.status === 'loading')
  const isNarrowed = shown.words.trim() !== '' || shown.only.length > 0

  const { onNew, onAddBuiltin } = deeds
  if (items.length === 0) {
    return (
      <PlaceEmpty
        place="skills"
        mayMake={onNew !== undefined}
        note={t('specs.help.empty.skills.who')}
        ways={[onAddBuiltin && { label: t('specs.help.empty.skills.add'), onPress: onAddBuiltin }, onNew && { label: t('specs.help.empty.skills.write'), onPress: onNew }]}
      />
    )
  }

  const rowOf = (skill: SkillSummary): RowWords => {
    const row = uses?.get(skill.id)
    const Symbol = AREA_ICONS[areaOf(skill)]
    const used = uses && (usedInYear(row) === 0 ? t(isYoung(skill, numbers.uses) ? 'specs.skills.home.unusedYet' : 'specs.skills.home.unused') : t('specs.skills.home.used', { count: usedNow(row), shown: formatNumber(usedNow(row), { locale }) }))
    const rules = skill.rules.length > 0 && `${t('specs.skills.page.rulesFor', { kinds: formatList(skill.rules.map((rule) => t(SKILL_RULE_KEYS[rule].label)), { locale }) })}.`
    const about = skill.issues.length > 0 ? skill.issues.map((issue) => t(SKILL_ISSUE_KEYS[issue])).join(' ') : (skill.description ?? t('specs.skills.page.noDescription'))
    const second = [rules, about].filter(Boolean).join(' ')
    const chips = [
      skill.issues.length > 0 && <span key="fix" className={`${CHIP} bg-destructive-tint text-destructive`} data-skill-issues={skill.issues.join(' ')}>{t('specs.skills.home.fix')}</span>,
      skill.newerVersion !== null && <span key="update" className={`${CHIP} bg-accent-tint text-accent`} data-skill-newer={skill.newerVersion}>{t('specs.skills.home.filter.update')}</span>,
      skill.changedHere && <span key="changed" className={`${CHIP} bg-foreground/[0.06] text-secondary`} data-skill-changed="">{t('specs.skills.home.filter.changed')}</span>,
    ].filter((chip) => chip !== false && chip !== undefined)
    const last = now.order === 'newest' ? t('specs.skills.home.addedOn', { date: formatDate(skill.createdAt, { locale }) }) : row && row.up + row.down > 0 ? <Thumbs row={row} /> : null
    return {
      id: skill.id,
      name: skill.title,
      ...(uses && used ? { told: used, brief: t('specs.skills.home.usedBrief', { count: usedNow(row), shown: formatNumber(usedNow(row), { locale }) }) } : {}),
      href: skillPath(org.slug, project.key, skill.name),
      symbol: <Symbol data-skill={skill.name} />,
      second,
      chips: chips.slice(0, 2) as [ReactNode, ReactNode],
      facts: [used, last].filter((fact) => fact !== null) as [ReactNode, ReactNode],
      actions: actionsOf(skill),
    }
  }

  const actionsOf = (skill: SkillSummary): RowAction[] => {
    const { onRename, onDelete, onPublish, onUpdate, onMerge, onKeep } = deeds
    const isLibrary = isLibraryCopy(skill)
    const isNewer = skill.newerVersion !== null
    return [
      ...(isNewer && onUpdate ? [{ id: 'update', label: t(isLibrary ? 'specs.skills.page.updateFromSource' : 'specs.skills.page.update'), icon: RefreshCw, run: () => onUpdate(skill) }] : []),
      ...(isNewer && isLibrary && onMerge ? [{ id: 'merge', label: t('specs.skills.page.mergeWithMine'), icon: GitMerge, run: () => onMerge(skill) }] : []),
      ...(isNewer && onKeep ? [{ id: 'keep', label: t('specs.skills.page.keepMine'), icon: Check, run: () => onKeep(skill) }] : []),
      ...(skill.library ? [{ id: 'library', label: t('specs.skills.home.openInLibrary'), icon: Library, href: librarySkillPath(org.slug, skill.library.skillId) }] : []),
      ...(onPublish ? [{ id: 'publish', label: t('specs.skills.home.publish'), icon: Share2, run: () => onPublish(skill) }] : []),
      ...(onRename ? [{ id: 'rename', label: t('specs.skills.page.rename'), icon: Pencil, run: () => onRename(skill) }] : []),
      ...(onDelete && !skill.protected ? [{ id: 'delete', label: t('specs.skills.page.delete'), icon: Trash2, danger: true, apart: true, run: () => onDelete(skill) }] : []),
    ]
  }

  return (
    <div className="flex min-w-0 flex-col gap-3" data-skill-lists="" data-skills-home={numbers.status}>
      <div ref={head} className="min-w-0 empty:not-data-kept-room:not-data-answer-waits:hidden" data-answer-waits={numbers.status === 'loading' ? '' : undefined}>{numbers.uses && <Head uses={numbers.uses} org={org} project={project} />}</div>
      <div ref={tools} className="flex min-w-0 flex-wrap items-center gap-2" data-skills-tools="">
        <SearchWords words={shown.words} onWords={(words) => onShow({ words })} />
        <label className="flex items-center gap-2">
          <span className={SPECS_LABEL}>{t('specs.skills.home.sort')}</span>
          <select value={now.order} onChange={(event) => onShow({ order: event.target.value as SkillOrder })} className={`${SPECS_FILTER_SELECT} pointer-coarse:min-h-11`} data-skills-sort="">
            {SKILL_ORDERS.map((order) => <option key={order} value={order} disabled={isOff(order)}>{t(ORDER_KEYS[order])}</option>)}
          </select>
        </label>
        {filters.length > 0 && <div role="group" aria-label={t('specs.skills.home.only')} className="flex min-w-0 flex-wrap gap-2">
          {filters.map((filter) => {
            const isOn = now.only.includes(filter)
            return (
              <button
                key={filter}
                type="button"
                aria-pressed={isOn}
                onClick={() => {
                  // The button goes with its press: the keyboard goes on at the search
                  if (isOn && !parts(filter)) tools.current?.querySelector('input')?.focus()
                  onShow({ only: isOn ? now.only.filter((f) => f !== filter) : [...now.only, filter] })
                }}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11 ${isOn ? 'border-accent/40 bg-accent-tint text-accent' : 'border-border bg-raised hover:bg-fill-hover'}`}
                data-skills-only={filter}
              >
                {t(FILTER_KEYS[filter])}
                {(filter !== 'unused' || uses) && <span className="font-semibold tabular-nums">{formatNumber(leftBy(filter), { locale })}</span>}
              </button>
            )
          })}
        </div>}
        <p role="status" className="ms-auto text-label-sm text-secondary tabular-nums" data-skills-found={found}>{isNarrowed && !isReading && t('specs.skills.home.found', { count: items.length, shown: formatNumber(found, { locale }), all: formatNumber(items.length, { locale }) })}</p>
      </div>
      {numbers.status === 'error' && (
        <p role="note" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm" data-skills-no-numbers="">
          {t('specs.skills.home.noNumbers')}
          <button type="button" className={`${SPECS_LINK} pointer-coarse:min-h-11`} onClick={onReadNumbers}>{t('specs.skills.home.readNumbers')}</button>
        </p>
      )}
      {said}
      {isReading && <SkeletonRows rows={12} label={t('specs.skills.page.loading')} />}
      {groups.length === 0 && !isReading && <NothingFound words={shown.words} filters={now.only.map((filter) => t(FILTER_KEYS[filter]))} onClear={() => onShow({ words: '', only: [] })} />}
      {groups.map(({ area, skills }) => (
        <section key={area ?? 'all'} aria-labelledby={`${id}-${area ?? 'all'}`} className="flex min-w-0 flex-col gap-1" data-skill-area={area ?? 'all'}>
          <h2 id={`${id}-${area ?? 'all'}`} className={area ? 'text-label font-semibold' : 'sr-only'}>{t(area ? SKILL_AREA_KEYS[area] : ORDER_KEYS[now.order])}</h2>
          <RowList items={skills} rowOf={rowOf} labelledBy={`${id}-${area ?? 'all'}`} problemOf={keepProblemOf} className={`${SPECS_PANEL} overflow-hidden`} />
        </section>
      ))}
    </div>
  )
}

function Thumbs({ row }: { row: SkillUseRow }) {
  const { t } = useTranslation()
  const [up, down] = [formatNumber(row.up), formatNumber(row.down)]
  return (
    <span role="img" aria-label={t('specs.skills.home.rated', { up, down })} title={t('specs.skills.home.rated', { up, down })} className="relative z-[1] flex items-center gap-1" data-skill-thumbs={`${row.up}/${row.down}`}>
      <ThumbsUp aria-hidden="true" className="size-3.5" />{up}
      <ThumbsDown aria-hidden="true" className="ms-1 size-3.5" />{down}
    </span>
  )
}

/** The words as they are typed; the address has them without the spaces around them. */
function SearchWords({ words, onWords }: { words: string; onWords(words: string): void }) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState(words)
  const written = useRef(words)
  useEffect(() => {
    // Back, or a link: the address has others than were written here
    if (words !== written.current) setTyped(words)
    written.current = words
  }, [words])
  return (
    <div className="w-full sm:w-64 [&_input]:h-8 [&_input]:rounded-md pointer-coarse:[&_input]:h-11">
      <ListSearch
        value={typed}
        maxLength={200}
        aria-label={t('specs.skills.home.search')}
        placeholder={t('specs.skills.home.search')}
        onChange={(event) => {
          setTyped(event.target.value)
          written.current = event.target.value.trim()
          onWords(event.target.value)
        }}
        data-skills-search=""
      />
    </div>
  )
}

/** The three that are used most, and one that nobody uses. */
function Head({ uses, org, project }: { uses: SkillUseList; org: Pick<CurrentOrg, 'slug'>; project: Pick<SpecProjectDetail, 'id' | 'key'> }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [isClosed, close] = useClosedAlert(`skill:${project.id}:${uses.suggestion?.skillId}`)
  const most = usedMost(uses)
  const suggested = uses.suggestion && uses.items.find((row) => row.skill.id === uses.suggestion!.skillId)?.skill
  const suggestion = uses.suggestion && suggested?.name && !isClosed ? { ...uses.suggestion, name: suggested.name, title: suggested.title ?? suggested.name } : null
  if (!most && !suggestion) return null
  const box = 'flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-label-sm'
  return (
    <div className="@container min-w-0">
      <div className={`grid min-w-0 gap-3 ${most && suggestion ? '@4xl:grid-cols-2' : ''}`}>
        {most && (
          <section aria-labelledby={`${id}-most`} className={`${SPECS_PANEL} ${box}`}>
            <UsedMost most={most} orgSlug={org.slug} projectKey={project.key} headingId={`${id}-most`} heading="h2" />
          </section>
        )}
        {suggestion && (
          <section aria-label={t('specs.skills.home.suggest.label')} className={`${box} rounded-xl border border-accent/30 bg-accent-tint`} data-skills-suggestion={suggestion.name}>
            <p className="min-w-0 flex-1 basis-64">
              {t('specs.skills.home.suggest.nobody', { title: suggestion.title })} {t(FACT_KEYS[suggestion.fact], { count: suggestion.count, shown: formatNumber(suggestion.count, { locale }) })}
            </p>
            <span className="flex flex-wrap gap-x-4 gap-y-2">
              <ShellLink href={skillPath(org.slug, project.key, suggestion.name)} className={`font-medium text-accent ${SPECS_LINK} pointer-coarse:min-h-11 pointer-coarse:inline-flex pointer-coarse:items-center`} data-skills-suggestion-open="">{t('specs.skills.home.suggest.open')}</ShellLink>
              <button type="button" className={`${SPECS_LINK} pointer-coarse:min-h-11`} onClick={close} data-skills-suggestion-close="">{t('specs.skills.home.suggest.notNow')}</button>
            </span>
          </section>
        )}
      </div>
    </div>
  )
}

/** What the address asks for, and how to change it. */
export function useSkillsShown(orgSlug: string, projectKey: string): [SkillsShown, (next: Partial<SkillsShown>) => void] {
  const search = useShellSearch()
  const shown = skillsShownOf(search)
  const latest = useRef(shown)
  latest.current = shown
  const show = (next: Partial<SkillsShown>) => {
    latest.current = { ...latest.current, ...next }
    navigateShell(`${skillsPath(orgSlug, projectKey)}${keepSheet(skillsQuery(latest.current))}`, { replace: true })
  }
  return [shown, show]
}
