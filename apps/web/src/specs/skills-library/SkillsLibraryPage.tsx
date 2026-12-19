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
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { LibraryScanLevel, LibrarySettings, LibrarySkill, LibrarySkillTarget, OrgRole, PlatformClient } from '@nexgile/platform-client'
import { PrimaryButton } from '../../pages/page-parts'
import { formatShortDateTime } from '../../settings/format'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { useShellTitle } from '../../shell/titles'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { librarySkillPath, specsHomePath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { FILTER_KEYS, isLibraryFilter, isLibraryTarget, LIBRARY_FILTERS, LIBRARY_TARGETS, libraryProblem, listQuery, loosens, mayLoosen, mayReview, SCAN_LEVEL_KEYS, TARGET_KEYS, type LibraryFilter } from './model'

export type LibraryClient = Pick<PlatformClient, 'call'>

/** How long typing pauses before the list is asked again. */
export const SEARCH_DEBOUNCE_MS = 300

const BADGE = 'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label-xs'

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
    <li className="flex flex-col gap-1 px-3 py-3" data-library-skill={skill.name} data-library-state={skill.state}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <ShellLink href={librarySkillPath(orgSlug, skill.id)} className="min-w-0 break-words font-mono font-medium underline-offset-2 hover:underline" data-library-skill-link="">
          {skill.name}
        </ShellLink>
        <LibraryBadges skill={skill} />
      </div>
      <p className="break-words text-label-sm text-foreground/80" data-library-description="">{skill.description || t('specs.skillsLibrary.noDescription')}</p>
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-label-sm text-foreground/70">
        <span data-library-approved={skill.approvedVersion ?? ''}>
          {skill.approvedVersion ? t('specs.skillsLibrary.list.approvedVersion', { version: skill.approvedVersion }) : t('specs.skillsLibrary.list.notApproved')}
        </span>
        {skill.workspaceInstalls > 0 && <span data-library-workspaces={skill.workspaceInstalls}>{t('specs.skillsLibrary.list.workspaces', { count: skill.workspaceInstalls })}</span>}
      </p>
    </li>
  )
}

export interface SkillsLibraryViewProps {
  orgSlug: string
  orgName: string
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
export function SkillsLibraryView({ orgSlug, orgName, filter, words, target = 'coding_agent', onTarget, skills, problem, onFilter, onWords, onRetry, settings }: SkillsLibraryViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const heading = usePageHeadingFocus()
  const searched = words.trim()
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 font-sans text-foreground" data-skills-library-page="">
      <header className="flex flex-col gap-2">
        <nav aria-label={t('specs.project.breadcrumb')}>
          <ShellLink href={specsHomePath(orgSlug)} className="text-label-sm text-foreground/70 underline-offset-2 hover:underline">{t('specs.project.home.title')}</ShellLink>
        </nav>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('specs.skillsLibrary.title')}</h1>
        <p className="text-label-sm text-foreground/70">{t('specs.skillsLibrary.intro', { org: orgName })}</p>
      </header>

      <div role="search" className="flex flex-col gap-3 sm:flex-row sm:items-end" aria-label={t('specs.skillsLibrary.search.region')}>
        <div className="flex flex-1 flex-col gap-1.5">
          <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('specs.skillsLibrary.search.label')}</label>
          <input
            id={`${id}-search`}
            type="search"
            value={words}
            maxLength={100}
            placeholder={t('specs.skillsLibrary.search.placeholder')}
            onChange={(event) => onWords(event.target.value)}
            className="h-9 rounded-md border border-border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-library-search=""
          />
        </div>
        {onTarget && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-target`} className="text-label-sm font-medium">{t('specs.skillsLibrary.target.label')}</label>
            <select
              id={`${id}-target`}
              value={target}
              onChange={(event) => isLibraryTarget(event.target.value) && onTarget(event.target.value)}
              className="h-9 rounded-md border border-border bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
              data-library-target=""
            >
              {LIBRARY_TARGETS.map((value) => (
                <option key={value} value={value}>{t(TARGET_KEYS[value])}</option>
              ))}
            </select>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-filter`} className="text-label-sm font-medium">{t('specs.skillsLibrary.filter.label')}</label>
          <select
            id={`${id}-filter`}
            value={filter}
            onChange={(event) => isLibraryFilter(event.target.value) && onFilter(event.target.value)}
            className="h-9 rounded-md border border-border bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
        <p role="status" className="text-label-sm text-foreground/70" data-library-empty={searched ? 'search' : 'none'}>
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
          <ul aria-label={t('specs.skillsLibrary.list.label')} className="divide-y divide-border rounded-md border border-border" data-library-list="">
            {skills.map((skill) => (
              <Row key={skill.id} skill={skill} orgSlug={orgSlug} />
            ))}
          </ul>
        </>
      )}
      {settings}
    </div>
  )
}

export interface LibrarySettingsFormProps {
  settings: LibrarySettings
  role: OrgRole
  saving: boolean
  problem: SpecsProblem | null
  /** "Saved" after the last change was kept. */
  saved: boolean
  locale: string
  onSave(next: { reviewRequired: boolean; scanLevel: LibraryScanLevel }): void
}

/** The library's settings (step 1), for Admins and Owners; the loosening choices are an Owner's. */
export function LibrarySettingsForm({ settings, role, saving, problem, saved, locale, onSave }: LibrarySettingsFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [reviewRequired, setReviewRequired] = useState(settings.reviewRequired)
  const [scanLevel, setScanLevel] = useState<LibraryScanLevel>(settings.scanLevel)
  // A new answer (saved, or read again) resets the form to it
  useEffect(() => {
    setReviewRequired(settings.reviewRequired)
    setScanLevel(settings.scanLevel)
  }, [settings.reviewRequired, settings.scanLevel])
  const owner = mayLoosen(role)
  const from = { reviewRequired: settings.reviewRequired, scanLevel: settings.scanLevel }
  const changed = reviewRequired !== settings.reviewRequired || scanLevel !== settings.scanLevel
  // An Admin may only tighten: the choices that would loosen are an Owner's
  const reviewOffLocked = !owner && settings.reviewRequired
  const warnLocked = !owner && settings.scanLevel === 'block-high'
  const when = settings.updatedAt ? formatShortDateTime(settings.updatedAt, locale) : null
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4 rounded-md border border-border p-4" data-library-settings="">
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-heading`} className="text-label font-semibold">{t('specs.skillsLibrary.settings.title')}</h2>
        <p className="text-label-sm text-foreground/70">{t('specs.skillsLibrary.settings.intro')}</p>
      </div>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (changed && !saving) onSave({ reviewRequired, scanLevel })
        }}
      >
        <div className="flex flex-col gap-1">
          <label className="flex items-start gap-2 text-label-sm">
            <input
              type="checkbox"
              checked={reviewRequired}
              disabled={saving || reviewOffLocked}
              aria-describedby={`${id}-review-hint`}
              onChange={(event) => setReviewRequired(event.target.checked)}
              className="mt-0.5 h-4 w-4 accent-accent"
              data-library-review-required=""
            />
            <span className="font-medium">{t('specs.skillsLibrary.settings.reviewRequired')}</span>
          </label>
          <p id={`${id}-review-hint`} className="pl-6 text-label-sm text-foreground/70">{t('specs.skillsLibrary.settings.reviewRequiredHint')}</p>
        </div>
        <fieldset className="flex flex-col gap-2" aria-describedby={`${id}-scan-hint`}>
          <legend className="text-label-sm font-medium">{t('specs.skillsLibrary.settings.scanLevel.label')}</legend>
          <p id={`${id}-scan-hint`} className="text-label-sm text-foreground/70">{t('specs.skillsLibrary.settings.scanLevel.hint')}</p>
          {(['block-high', 'warn'] as const).map((level) => (
            <label key={level} className="flex items-center gap-2 text-label-sm">
              <input
                type="radio"
                name={`${id}-scan-level`}
                value={level}
                checked={scanLevel === level}
                disabled={saving || (level === 'warn' && warnLocked)}
                onChange={() => setScanLevel(level)}
                className="h-4 w-4 accent-accent"
                data-library-scan-level={level}
              />
              {t(SCAN_LEVEL_KEYS[level])}
            </label>
          ))}
        </fieldset>
        {!owner && (reviewOffLocked || warnLocked) && (
          <p className="text-label-sm text-foreground/70" data-library-owner-only="">{t('specs.skillsLibrary.settings.ownerOnly')}</p>
        )}
        {owner && changed && loosens(from, { reviewRequired, scanLevel }) && (
          <p className="text-label-sm text-foreground/70" data-library-reauth-note="">{t('specs.skillsLibrary.settings.reauthNote')}</p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <PrimaryButton type="submit" disabled={!changed || saving} aria-disabled={!changed || saving} data-library-settings-save="">
            {saving ? t('specs.skillsLibrary.settings.saving') : t('specs.skillsLibrary.settings.save')}
          </PrimaryButton>
          <p role="status" className="text-label-sm text-foreground/70" data-library-settings-saved={saved ? 'yes' : ''}>
            {saved ? t('specs.skillsLibrary.settings.saved') : when ? t('specs.skillsLibrary.settings.updatedAt', { when }) : ''}
          </p>
        </div>
        <SpecsProblemNotice problem={problem} />
      </form>
    </section>
  )
}

/** The settings with their data: read once, saved with PATCH (only what changed is sent). */
function LibrarySettingsSection({ orgId, role, client, locale }: { orgId: string; role: OrgRole; client: LibraryClient; locale: string }) {
  const [settings, setSettings] = useState<LibrarySettings | null>(null)
  const [loadProblem, setLoadProblem] = useState<SpecsProblem | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const load = useCallback(async () => {
    setLoadProblem(null)
    try {
      setSettings(await client.call('skills.library.settings.get', { params: { orgId } }))
    } catch (error) {
      setLoadProblem(libraryProblem(error))
    }
  }, [client, orgId])
  useEffect(() => {
    void load()
  }, [load])
  if (loadProblem) return <SpecsProblemNotice problem={loadProblem} onRetry={() => void load()} />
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
      setSettings(await client.call('skills.library.settings.update', { params: { orgId }, body }))
      setSaved(true)
    } catch (error) {
      setProblem(libraryProblem(error))
    } finally {
      setSaving(false)
    }
  }
  return <LibrarySettingsForm settings={settings} role={role} saving={saving} problem={problem} saved={saved} locale={locale} onSave={(next) => void save(next)} />
}

/** `?q=`, `?state=` and `?for=specs` keep the person's search in the address. */
function readSearch(): { filter: LibraryFilter; words: string; target: LibrarySkillTarget } {
  const params = typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search)
  const state = params.get('state')
  return { filter: isLibraryFilter(state) ? state : 'active', words: (params.get('q') ?? '').slice(0, 100), target: params.get('for') === 'specs' ? 'specs_agent' : 'coding_agent' }
}

function writeSearch(filter: LibraryFilter, words: string, target: LibrarySkillTarget): void {
  if (typeof history === 'undefined') return
  const url = new URL(location.href)
  if (target === 'specs_agent') url.searchParams.set('for', 'specs')
  else url.searchParams.delete('for')
  if (filter === 'active') url.searchParams.delete('state')
  else url.searchParams.set('state', filter)
  if (words.trim()) url.searchParams.set('q', words.trim())
  else url.searchParams.delete('q')
  history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

export default function SkillsLibraryPage({ client = platform }: { client?: LibraryClient }) {
  const org = useCurrentOrg()
  const { i18n } = useTranslation()
  useShellTitle('specs.skillsLibrary.title')
  const [search, setSearch] = useState(readSearch)
  const [skills, setSkills] = useState<LibrarySkill[] | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const asked = useRef(0)

  const load = useCallback(async (filter: LibraryFilter, words: string, target: LibrarySkillTarget) => {
    const round = ++asked.current
    setProblem(null)
    try {
      const answer = await client.call('skills.library.list', { params: { orgId: org.orgId }, query: listQuery(filter, words, target) })
      if (round === asked.current) setSkills(answer.skills)
    } catch (error) {
      if (round === asked.current) setProblem(libraryProblem(error))
    }
  }, [client, org.orgId])

  // The filter at once; the words once typing pauses
  useEffect(() => {
    const timer = setTimeout(() => void load(search.filter, search.words, search.target), search.words ? SEARCH_DEBOUNCE_MS : 0)
    return () => clearTimeout(timer)
  }, [load, search.filter, search.words, search.target])

  const change = (next: { filter: LibraryFilter; words: string; target: LibrarySkillTarget }) => {
    // another kind of skills: the old list is not shown under the new filter while it loads
    if (next.target !== search.target) setSkills(null)
    setSearch(next)
    writeSearch(next.filter, next.words, next.target)
  }

  return (
    <SkillsLibraryView
      orgSlug={org.slug}
      orgName={org.name}
      filter={search.filter}
      words={search.words}
      target={search.target}
      onTarget={(target) => change({ ...search, target })}
      skills={skills}
      problem={problem}
      onFilter={(filter) => change({ ...search, filter })}
      onWords={(words) => change({ ...search, words })}
      onRetry={() => void load(search.filter, search.words, search.target)}
      settings={mayReview(org.role) ? <LibrarySettingsSection orgId={org.orgId} role={org.role} client={client} locale={i18n.language || 'en'} /> : undefined}
    />
  )
}
