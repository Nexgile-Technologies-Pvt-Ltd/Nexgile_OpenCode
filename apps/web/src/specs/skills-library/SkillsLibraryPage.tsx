/**
 * The organisation's Skills Library, `/o/:orgSlug/specs/skills-library` (SAG-03 step 7): every skill people published
 * from a desktop app or a cloud workspace, with a search (part of a name or description) and a filter (active,
 * deprecated, all). Each row says which version is approved (what desktop apps and cloud workspaces load), how many
 * wait for review, whether it is for everyone, installed for the person or in cloud workspaces. A row opens the
 * skill's page. Admins and Owners also get the library's settings: "Admins approve new skills and versions" and what a
 * high scan finding does; only an Owner loosens them, after a recent sign-in (PLT-03, which the session handles).
 *
 * Every member reads the list (`skills.library.list`); a member sees pending and rejected versions only of their own
 * publishing, Admins and Owners all of them (the server's rule).
 *
 * SSK-4: a second filter says whose skills are listed: coding agents' (the default; desktop apps and cloud workspaces
 * load them) or the Specs agent's (published from spec projects' Skills tabs, which add them from there), `?for=specs`.
 */
import { SPECS_BADGE as BADGE } from '../components/specs-styles'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Library, Settings2 } from 'lucide-react'
import type { LibraryScanLevel, LibrarySettings, LibrarySkill, LibrarySkillTarget, MemberStanding, PlatformClient } from '@nexgile/platform-client'
import { PrimaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { formatShortDateTime } from '../../settings/format'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellTitle } from '../../shell/titles'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_CONTROL, SPECS_FIELD, SPECS_PANEL, SpecsScreen } from '../components/SpecsScreen'
import { useLiveForm } from '../edit-version'
import { useInAddress } from '../hooks/useInAddress'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { ORG_PAGE_REFRESH_MS } from '../org-pages'
import { librarySkillPath } from '../paths'
import { SpecsSearchBar } from '../search/SearchBox'
import type { SpecsProblem } from '../specs-errors'
import { FILTER_KEYS, isLibraryFilter, isLibraryTarget, LIBRARY_FILTERS, LIBRARY_TARGETS, libraryProblem, listQuery, loosens, mayLoosen, mayReview, SCAN_LEVEL_KEYS, TARGET_KEYS, type LibraryFilter } from './model'

export type LibraryClient = Pick<PlatformClient, 'call'>

/** How long typing pauses before the list is asked again. */
export const SEARCH_DEBOUNCE_MS = 300


export function LibraryBadges({ skill }: { skill: LibrarySkill }) {
  const { t } = useTranslation()
  return (
    <>
      {skill.state === 'deprecated' && <span className={`${BADGE} border-border text-foreground/70`} data-library-badge="deprecated">{t('specs.skillsLibrary.badge.deprecated')}</span>}
      {skill.forEveryone && skill.state === 'active' && <span className={`${BADGE} border-success/40 text-success`} data-library-badge="for-everyone">{t('specs.skillsLibrary.badge.forEveryone')}</span>}
      {skill.installedForMe && <span className={`${BADGE} border-border text-foreground/80`} data-library-badge="installed-for-me">{t('specs.skillsLibrary.badge.installedForMe')}</span>}
      {skill.pendingVersions > 0 && (
        <span className={`${BADGE} border-accent/50 bg-accent/10 text-foreground`} data-library-badge="pending">
          {t('specs.skillsLibrary.badge.pending', { count: skill.pendingVersions })}
        </span>
      )}
    </>
  )
}

function Row({ skill, orgSlug }: { skill: LibrarySkill; orgSlug: string }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-4 py-3 [overflow-wrap:anywhere] sm:px-6 sm:py-4" data-library-skill={skill.name} data-library-state={skill.state}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <ShellLink href={librarySkillPath(orgSlug, skill.id)} className="min-w-0 font-mono font-semibold underline-offset-4 hover:text-accent hover:underline" data-library-skill-link="">
          {skill.name}
        </ShellLink>
        <LibraryBadges skill={skill} />
      </div>
      <p className="break-words text-label-sm text-foreground/80" data-library-description="">{skill.description || t('specs.skillsLibrary.noDescription')}</p>
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-label-sm text-foreground/70">
        <span data-library-approved={skill.approvedVersion ?? ''}>
          {!skill.approvedVersion
            ? t('specs.skillsLibrary.list.notApproved')
            // Nothing loads a deprecated skill: its approved version is not in use
            : t(skill.state === 'deprecated' ? 'specs.skillsLibrary.list.lastApprovedVersion' : 'specs.skillsLibrary.list.approvedVersion', { version: skill.approvedVersion })}
        </span>
        {skill.workspaceInstalls > 0 && <span data-library-workspaces={skill.workspaceInstalls}>{t('specs.skillsLibrary.list.workspaces', { count: skill.workspaceInstalls })}</span>}
      </p>
    </li>
  )
}

export interface SkillsLibraryViewProps {
  orgSlug: string
  orgName: string
  search?: ReactNode
  filter: LibraryFilter
  words: string
  /** SSK-4: whose skills are listed (coding agents' when not given). */
  target?: LibrarySkillTarget
  onTarget?(target: LibrarySkillTarget): void
  /** null while the list loads. */
  skills: readonly LibrarySkill[] | null
  problem: SpecsProblem | null
  onFilter(filter: LibraryFilter): void
  onWords(words: string): void
  onRetry(): void
  /** The settings section (Admins and Owners). */
  settings?: ReactNode
}

/** The page without its data hooks (unit tests render it with `react-dom/server`). */
export function SkillsLibraryView({ orgSlug, orgName, search, filter, words, target = 'coding_agent', onTarget, skills, problem, onFilter, onWords, onRetry, settings }: SkillsLibraryViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const searched = words.trim()
  return (
    <SpecsScreen orgSlug={orgSlug} title={t('specs.skillsLibrary.title')} description={t('specs.skillsLibrary.intro', { org: orgName })} search={search} data-skills-library-page="">
      <div role="search" className={`${SPECS_PANEL} flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:p-5`} aria-label={t('specs.skillsLibrary.search.region')}>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('specs.skillsLibrary.search.label')}</label>
          <input
            id={`${id}-search`}
            type="search"
            value={words}
            maxLength={100}
            placeholder={t('specs.skillsLibrary.search.placeholder')}
            onChange={(event) => onWords(event.target.value)}
            className={SPECS_FIELD}
            data-library-search=""
          />
        </div>
        {onTarget && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-target`} className="text-label-sm font-medium">{t('specs.skillsLibrary.target.label')}</label>
            <select
              id={`${id}-target`}
              value={target}
              onChange={(event) => isLibraryTarget(event.target.value) && onTarget(event.target.value)}
              className={SPECS_FIELD}
              data-library-target=""
            >
              {LIBRARY_TARGETS.map((value) => (
                <option key={value} value={value}>{t(TARGET_KEYS[value])}</option>
              ))}
            </select>
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-filter`} className="text-label-sm font-medium">{t('specs.skillsLibrary.filter.label')}</label>
          <select
            id={`${id}-filter`}
            value={filter}
            onChange={(event) => isLibraryFilter(event.target.value) && onFilter(event.target.value)}
            className={SPECS_FIELD}
            data-library-filter=""
          >
            {LIBRARY_FILTERS.map((f) => (
              <option key={f} value={f}>{t(FILTER_KEYS[f])}</option>
            ))}
          </select>
        </div>
      </div>

      {target === 'specs_agent' && <p className="text-label-sm text-foreground/70" data-library-target-note="">{t('specs.skillsLibrary.target.specsAgentNote')}</p>}
      {problem ? (
        <SpecsProblemNotice problem={problem} onRetry={onRetry} />
      ) : skills === null ? (
        <SkeletonRows rows={3} label={t('specs.skillsLibrary.loading')} />
      ) : skills.length === 0 ? (
        <p role="status" className={`${SPECS_PANEL} flex flex-col items-center gap-3 px-4 py-6 text-center text-label text-muted-foreground sm:py-8`} data-library-empty={searched ? 'search' : 'none'}>
          <Library aria-hidden="true" className="size-10 rounded-xl bg-accent-tint p-2.5 text-accent" />
          {searched
            ? t('specs.skillsLibrary.emptySearch', { query: searched })
            : filter === 'deprecated'
              ? t('specs.skillsLibrary.emptyDeprecated')
              : target === 'specs_agent'
                ? t('specs.skillsLibrary.emptySpecsAgent')
                : t('specs.skillsLibrary.empty', { org: orgName })}
        </p>
      ) : (
        <>
          <p role="status" className="sr-only">{t('specs.skillsLibrary.count', { count: skills.length })}</p>
          <ul aria-label={t('specs.skillsLibrary.list.label')} className={`${SPECS_PANEL} divide-y divide-border`} data-library-list="">
            {skills.map((skill) => (
              <Row key={skill.id} skill={skill} orgSlug={orgSlug} />
            ))}
          </ul>
        </>
      )}
      {settings}
    </SpecsScreen>
  )
}

export interface LibrarySettingsFormProps {
  settings: LibrarySettings
  who: MemberStanding
  saving: boolean
  problem: SpecsProblem | null
  /** "Saved" after the last change was kept. */
  saved: boolean
  locale: string
  onSave(next: { reviewRequired: boolean; scanLevel: LibraryScanLevel }): void
}

const valuesOf = ({ reviewRequired, scanLevel }: LibrarySettings) => ({ reviewRequired, scanLevel })

/** The library's settings (step 1), for Admins and Owners; the loosening choices are an Owner's. */
export function LibrarySettingsForm({ settings, who, saving, problem, saved, locale, onSave }: LibrarySettingsFormProps) {
  const { t } = useTranslation()
  const id = useId()
  // what somebody else saves comes into the field that this person left as it was
  const { values: { reviewRequired, scanLevel }, set } = useLiveForm(settings, valuesOf)
  const owner = mayLoosen(who)
  const from = valuesOf(settings)
  const changed = reviewRequired !== settings.reviewRequired || scanLevel !== settings.scanLevel
  useUnsavedSettings(changed && !saving)
  // An Admin may only tighten: the choices that would loosen are an Owner's
  const reviewOffLocked = !owner && settings.reviewRequired
  const warnLocked = !owner && settings.scanLevel === 'block-high'
  const when = settings.updatedAt ? formatShortDateTime(settings.updatedAt, locale) : null
  return (
    <section aria-labelledby={`${id}-heading`} className={`${SPECS_PANEL} flex flex-col gap-4 p-4 sm:p-6`} data-library-settings="">
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-heading`} className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
          <Settings2 aria-hidden="true" className="size-8 shrink-0 rounded-lg bg-accent-tint p-2 text-accent" />
          {t('specs.skillsLibrary.settings.title')}
        </h2>
        <p className="text-label-sm text-muted-foreground">{t('specs.skillsLibrary.settings.intro')}</p>
      </div>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (changed && !saving) onSave({ reviewRequired, scanLevel })
        }}
      >
        <div className="grid items-start gap-4 md:grid-cols-2 md:gap-6">
          <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-sunken p-3">
            <label className="flex items-start gap-2 text-label-sm">
              <input
                type="checkbox"
                checked={reviewRequired}
                disabled={saving || reviewOffLocked}
                aria-describedby={`${id}-review-hint`}
                onChange={(event) => set({ reviewRequired: event.target.checked })}
                className="mt-0.5 size-4 shrink-0 accent-accent-solid"
                data-library-review-required=""
              />
              <span className="font-medium">{t('specs.skillsLibrary.settings.reviewRequired')}</span>
            </label>
            <p id={`${id}-review-hint`} className="pl-6 text-label-sm text-foreground/70">{t('specs.skillsLibrary.settings.reviewRequiredHint')}</p>
          </div>
          <fieldset className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-sunken px-3 pb-3" aria-describedby={`${id}-scan-hint`}>
            <legend className="px-1 text-label-sm font-medium">{t('specs.skillsLibrary.settings.scanLevel.label')}</legend>
            <p id={`${id}-scan-hint`} className="text-label-sm text-foreground/70">{t('specs.skillsLibrary.settings.scanLevel.hint')}</p>
            {(['block-high', 'warn'] as const).map((level) => (
              <label key={level} className="flex items-center gap-2 text-label-sm">
                <input
                  type="radio"
                  name={`${id}-scan-level`}
                  value={level}
                  checked={scanLevel === level}
                  disabled={saving || (level === 'warn' && warnLocked)}
                  onChange={() => set({ scanLevel: level })}
                  className="size-4 shrink-0 accent-accent-solid"
                  data-library-scan-level={level}
                />
                {t(SCAN_LEVEL_KEYS[level])}
              </label>
            ))}
          </fieldset>
        </div>
        {!owner && (reviewOffLocked || warnLocked) && (
          <p className="text-label-sm text-foreground/70" data-library-owner-only="">{t('specs.skillsLibrary.settings.ownerOnly')}</p>
        )}
        {owner && changed && loosens(from, { reviewRequired, scanLevel }) && (
          <p className="text-label-sm text-foreground/70" data-library-reauth-note="">{t('specs.skillsLibrary.settings.reauthNote')}</p>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
          <PrimaryButton className={SPECS_CONTROL} type="submit" disabled={!changed || saving} aria-disabled={!changed || saving} data-library-settings-save="">
            {saving ? t('specs.skillsLibrary.settings.saving') : t('specs.skillsLibrary.settings.save')}
          </PrimaryButton>
          <p role="status" data-press-result="" className="text-label-sm text-foreground/70" data-library-settings-saved={saved ? 'yes' : ''}>
            {saved ? t('specs.skillsLibrary.settings.saved') : when ? t('specs.skillsLibrary.settings.updatedAt', { when }) : ''}
          </p>
        </div>
        <SpecsProblemNotice problem={problem} />
      </form>
    </section>
  )
}

/** The settings with their data: read again while the page is open, saved with PATCH (only what changed is sent). */
function LibrarySettingsSection({ orgId, who, client, locale }: { orgId: string; who: MemberStanding; client: LibraryClient; locale: string }) {
  const [settings, setSettings] = useState<LibrarySettings | null>(null)
  const [loadProblem, setLoadProblem] = useState<SpecsProblem | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  /** The newest question counts: an answer from before a save would show the old settings as those of now. */
  const reads = useRef(0)
  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const value = await client.call('skills.library.settings.get', { params: { orgId } })
      if (mine !== reads.current) return
      setSettings(value)
      setLoadProblem(null)
    } catch (error) {
      if (mine === reads.current) setLoadProblem(libraryProblem(error))
    }
  }, [client, orgId])
  useEffect(() => {
    void load()
  }, [load])
  usePeriodicRefresh(() => void load(), ORG_PAGE_REFRESH_MS)
  if (loadProblem && !settings) return <SpecsProblemNotice problem={loadProblem} onRetry={() => void load()} />
  if (!settings) return null
  const save = async (next: { reviewRequired: boolean; scanLevel: LibraryScanLevel }) => {
    setSaving(true)
    setSaved(false)
    setProblem(null)
    try {
      const body = {
        ...(next.reviewRequired !== settings.reviewRequired ? { reviewRequired: next.reviewRequired } : {}),
        ...(next.scanLevel !== settings.scanLevel ? { scanLevel: next.scanLevel } : {}),
      }
      const value = await client.call('skills.library.settings.update', { params: { orgId }, body })
      reads.current++
      setSettings(value)
      setSaved(true)
    } catch (error) {
      setProblem(libraryProblem(error))
    } finally {
      setSaving(false)
    }
  }
  return <LibrarySettingsForm settings={settings} who={who} saving={saving} problem={problem} saved={saved} locale={locale} onSave={(next) => void save(next)} />
}

/** `?q=`, `?state=` and `?for=specs` keep the person's search in the address. */
interface LibrarySearch { filter: LibraryFilter; words: string; target: LibrarySkillTarget }
function librarySearchIn(search: string): LibrarySearch {
  const params = new URLSearchParams(search)
  const state = params.get('state')
  return { filter: isLibraryFilter(state) ? state : 'active', words: (params.get('q') ?? '').slice(0, 100), target: params.get('for') === 'specs' ? 'specs_agent' : 'coding_agent' }
}

function searchOfLibrary({ filter, words, target }: LibrarySearch, search: string): string {
  const params = new URLSearchParams(search)
  for (const [name, value] of [['for', target === 'specs_agent' && 'specs'], ['state', filter !== 'active' && filter], ['q', words.trim()]] as const) {
    if (value) params.set(name, value)
    else params.delete(name)
  }
  return params.size > 0 ? `?${params}` : ''
}

export default function SkillsLibraryPage({ client = platform }: { client?: LibraryClient }) {
  const org = useCurrentOrg()
  const { i18n } = useTranslation()
  useShellTitle('specs.skillsLibrary.title')
  const [search, setSearch] = useInAddress(librarySearchIn, searchOfLibrary)
  const [skills, setSkills] = useState<LibrarySkill[] | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const asked = useRef(0)

  /** `isQuiet`: the list stands there already, and stays when the server does not answer this time. */
  const load = useCallback(async (filter: LibraryFilter, words: string, target: LibrarySkillTarget, isQuiet = false) => {
    const round = ++asked.current
    if (!isQuiet) setProblem(null)
    try {
      const answer = await client.call('skills.library.list', { params: { orgId: org.orgId }, query: listQuery(filter, words, target) })
      if (round !== asked.current) return
      setSkills(answer.skills)
      setProblem(null)
    } catch (error) {
      if (round === asked.current && !isQuiet) setProblem(libraryProblem(error))
    }
  }, [client, org.orgId])

  // The filter at once; the words once typing pauses
  useEffect(() => {
    const timer = setTimeout(() => void load(search.filter, search.words, search.target), search.words ? SEARCH_DEBOUNCE_MS : 0)
    return () => clearTimeout(timer)
  }, [load, search.filter, search.words, search.target])

  usePeriodicRefresh(() => {
    if (skills) void load(search.filter, search.words, search.target, true)
  }, ORG_PAGE_REFRESH_MS)

  const change = (next: LibrarySearch) => {
    // another kind of skills: the old list is not shown under the new filter while it loads
    if (next.target !== search.target) setSkills(null)
    setSearch(next)
  }

  return (
    <SkillsLibraryView
      orgSlug={org.slug}
      orgName={org.name}
      search={<SpecsSearchBar embedded />}
      filter={search.filter}
      words={search.words}
      target={search.target}
      onTarget={(target) => change({ ...search, target })}
      skills={skills}
      problem={problem}
      onFilter={(filter) => change({ ...search, filter })}
      onWords={(words) => change({ ...search, words })}
      onRetry={() => void load(search.filter, search.words, search.target)}
      settings={mayReview(org) ? <LibrarySettingsSection orgId={org.orgId} who={org} client={client} locale={i18n.language || 'en'} /> : undefined}
    />
  )
}
