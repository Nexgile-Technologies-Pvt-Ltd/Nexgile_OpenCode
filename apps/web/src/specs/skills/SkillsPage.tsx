/**
 * A project's skills for its agent, `/o/:orgSlug/specs/:projectKey/skills` (SSK-1 step 4): the skills grouped by
 * category (`SKILL_CATEGORIES` order, then by title), each with its file in a repository, its description and what
 * would not work in its front matter; New skill and Upload for people allowed `spec.create`, Rename and Delete for
 * people allowed `document.edit` (the server checks both; a Viewer or Commenter sees the list read only). A skill
 * opens on its own page (`ProjectDocPage`, the collaborative editor with the Skill tab).
 *
 * SSK-2: the project's three writing-rules skills (`protected`) carry a "Writing rules" badge and have no Delete: an
 * Editor reads instead that they can be edited and renamed but not deleted (the server refuses with `skill_protected`).
 *
 * SSK-2.2: a skill tied to kinds of writing says which ("Writing rules for: Requirements"), its default included.
 *
 * SSK-3.1: a copy of another built-in skill carries a "Built-in" badge. A copy for which Nexgile ships a newer version
 * says so ("A newer version is available"); people allowed `document.edit` get Update (after a question) and Keep mine
 * (at once; the notice comes back for the next version). **Add built-in skill** (people allowed `spec.create`) lists
 * the built-in skills the project has no copy of, including one the team deleted.
 *
 * SSK-4: sharing through the organisation's Skills Library (while its kill switch is on). People allowed `document.edit`
 * get **Publish** on each skill (a version of a Specs agent skill of the library, after a question); people allowed
 * `spec.create` get **Add from library** (the library's approved Specs agent skills the project lacks). A copy, or the
 * skill that was published, carries a "Library" badge and links to its library page; when the library has a newer
 * approved version, people allowed `document.edit` get **Update from source**, **Merge with mine** (the differences as
 * the agent's suggestions, after a question) and **Keep mine**.
 *
 * LRN-2: on the new screens the list is `SkillsHome.tsx`, with the same dialogs: one line for each skill, and how often it is used.
 *
 * LRN-5: on the new screens what **Improve our skills** proposes stands above the list, as on **Automations**.
 *
 * The list is read again when SPC-02's project event stream says something changed, and every minute. A failure
 * reading it shows the Specs sentence with Retry; a quiet read that fails keeps the list and says so under it.
 */
import { SpecsIcon } from '../components/SpecsIcon'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_SKILLS_PER_PROJECT, SKILL_CATEGORIES, type SkillSummary, type SpecProjectDetail } from '@nexgile/platform-client'
import { skillFilePath } from '@nexgile/spec-model/skills'
import { formatList, formatNumber } from '../../format'
import { relativeTime } from '../../cloud/agents/relative-time'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { codeOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { navigateShell } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { BookOpen, CheckSquare, ClipboardList, FlaskConical, Library, MessageSquareText, Palette, Pencil, Plus, Puzzle, Share2, Sparkles, Trash2, Upload } from 'lucide-react'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { ProposalsBox } from '../automations/ProposalsBox'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { librarySkillPath, skillPath, skillsLibraryPath } from '../paths'
import { projectAllows } from '../permissions'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { SkillRatingsSection } from './SkillRatings'
import { AddBuiltinSkillDialog, AddLibrarySkillDialog, DeleteSkillDialog, MergeLibrarySkillDialog, NewSkillDialog, PublishSkillDialog, RenameSkillDialog, UpdateBuiltinSkillDialog, UploadSkillsDialog } from './SkillDialogs'
import { SkillsBar, SkillsHome, useSkillsShown, type SkillDeeds } from './SkillsHome'
import { isBare, isBegun } from './skill-list'
import { isLibraryCopy, libraryCopyProblem, SKILL_CATEGORY_KEYS, SKILL_ISSUE_KEYS, SKILL_RULE_KEYS, skillProblem } from './skills-model'
import { useSkillUses } from './use-skill-uses'
import { serverNow } from '../../server-clock'

/** How often an open Skills tab reads its list again when no event came. */
export const SKILLS_REFRESH_MS = 60_000

const CATEGORY_ICONS = {
  general: Sparkles,
  knowledge: BookOpen,
  requirements: ClipboardList,
  design: Palette,
  work_items: CheckSquare,
  feedback: MessageSquareText,
  tests: FlaskConical,
}
const SKILL_ACTION = 'inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 py-1 text-label-sm font-medium text-muted-foreground hover:bg-fill-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'

export type SkillListState = { status: 'loading' } | { status: 'ready'; items: SkillSummary[]; error: unknown } | { status: 'error'; error: unknown }

export interface SkillListsProps {
  orgSlug: string
  projectKey: string
  state: SkillListState
  now: number
  mayCreate: boolean
  mayEdit: boolean
  onNew(): void
  onUpload(): void
  onRename(skill: SkillSummary): void
  onDelete(skill: SkillSummary): void
  onRetry(): void
  /** SSK-3.1 (optional for the SSK-1 tests that render the list alone). */
  onAddBuiltin?(): void
  onUpdate?(skill: SkillSummary): void
  onKeep?(skill: SkillSummary): void
  /** SSK-4: the Skills Library is on (its kill switch): Publish, Add from library and Merge with mine show. */
  libraryOn?: boolean
  onPublish?(skill: SkillSummary): void
  onAddFromLibrary?(): void
  onMerge?(skill: SkillSummary): void
  /** The skill whose Keep mine is on its way (its buttons wait). */
  keeping?: string | null
  /** What a Keep mine that failed said, by skill id. */
  keepProblem?: { skillId: string; problem: SpecsProblem } | null
}

/** The page's body, apart from the requests (unit tests render it with `react-dom/server`). */
export function SkillLists({ orgSlug, projectKey, state, now, mayCreate, mayEdit, onNew, onUpload, onRename, onDelete, onRetry, onAddBuiltin, onUpdate, onKeep, libraryOn = false, onPublish, onAddFromLibrary, onMerge, keeping = null, keepProblem = null }: SkillListsProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const intro = <p className="max-w-3xl text-label-sm text-muted-foreground">{t('specs.skills.page.intro')}</p>
  if (state.status === 'loading') return <>{intro}<SkeletonRows rows={6} label={t('specs.skills.page.loading')} /></>
  if (state.status === 'error') return <>{intro}<SpecsProblemNotice problem={specsProblem(state.error)} onRetry={onRetry} /></>
  const items = state.items
  const full = items.length >= MAX_SKILLS_PER_PROJECT
  const actions = mayCreate && (
    <div className="flex min-w-0 flex-wrap gap-2 [&>button]:min-h-10 [&>button]:gap-2 [&>button]:px-3">
      <PrimaryButton onClick={onNew} disabled={full} aria-disabled={full} data-new-skill="">
        <Plus aria-hidden="true" className="size-4 shrink-0" />
        {t('specs.skills.page.newSkill')}
      </PrimaryButton>
      <SecondaryButton onClick={onUpload} disabled={full} aria-disabled={full} data-upload-skills-open="">
        <Upload aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        {t('specs.skills.page.upload')}
      </SecondaryButton>
      {onAddBuiltin && (
        <SecondaryButton onClick={onAddBuiltin} disabled={full} aria-disabled={full} data-add-builtin-open="">
          <Puzzle aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {t('specs.skills.page.addBuiltin')}
        </SecondaryButton>
      )}
      {libraryOn && onAddFromLibrary && (
        <SecondaryButton onClick={onAddFromLibrary} disabled={full} aria-disabled={full} data-add-library-open="">
          <Library aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {t('specs.skills.page.addFromLibrary')}
        </SecondaryButton>
      )}
    </div>
  )
  const toolbar = (
    <header className={`${SPECS_PANEL} flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3 sm:gap-4 sm:px-5 sm:py-4`} data-skills-toolbar="">
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2">
        {intro}
        <p className="text-label-sm font-medium tabular-nums" data-skills-count={items.length}>{t('specs.skills.page.count', { count: items.length, shown: formatNumber(items.length, { locale }), max: formatNumber(MAX_SKILLS_PER_PROJECT, { locale }) })}</p>
        {full && mayCreate && <p className="text-label-sm text-muted-foreground" data-skills-full="">{t('specs.skills.page.full', { max: MAX_SKILLS_PER_PROJECT })}</p>}
      </div>
      {actions}
    </header>
  )
  if (items.length === 0) {
    return (
      <>
        {toolbar}
        <ProjectEmpty icon={Sparkles} data-skills-empty="">
          <h2 className="text-label-lg font-semibold">{t('specs.skills.page.emptyTitle')}</h2>
          <p className="text-label-sm text-muted-foreground">{mayCreate ? t('specs.skills.page.emptyCreate') : t('specs.skills.page.emptyReadOnly')}</p>
          {state.error !== null && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={onRetry} />}
        </ProjectEmpty>
      </>
    )
  }
  const groups = SKILL_CATEGORIES.map((category) => ({ category, skills: items.filter((skill) => skill.category === category) })).filter((group) => group.skills.length > 0)
  return (
    <div className="flex min-w-0 flex-col gap-4 sm:gap-5" data-skill-lists="">
      {toolbar}
      {groups.map(({ category, skills }) => {
        const id = `skills-${category}`
        const Icon = CATEGORY_ICONS[category]
        return (
          <section key={category} aria-labelledby={id} className={`${SPECS_PANEL} min-w-0`} data-skill-category-section={category}>
            <header className="flex items-center gap-3 border-b border-border px-4 py-3 sm:px-5">
              <SpecsIcon><Icon className="size-5" /></SpecsIcon>
              <div className="min-w-0">
                <h2 id={id} className="text-xl font-semibold tracking-tight">{t(SKILL_CATEGORY_KEYS[category].label)}</h2>
                <p className="text-label-sm text-muted-foreground">{t(SKILL_CATEGORY_KEYS[category].hint)}</p>
              </div>
            </header>
            <ul role="list" className="grid min-w-0 gap-3 p-3 sm:p-4 lg:grid-cols-2" aria-labelledby={id}>
              {skills.map((skill) => (
                <li key={skill.id} className="flex min-w-0 flex-col rounded-lg border border-border bg-background" data-skill={skill.name}>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-3 sm:p-4">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <ShellLink href={skillPath(orgSlug, projectKey, skill.name)} className="min-w-0 break-words text-label font-semibold underline-offset-4 hover:text-accent hover:underline" data-skill-link="">
                        <span {...nameProps(skill.title, 120)} />
                      </ShellLink>
                      {skill.protected && (
                        <span className="inline-flex w-fit shrink-0 items-center rounded-full border border-border px-2 py-0.5 text-label-sm text-foreground/80" data-skill-protected="">
                          {t('specs.skills.page.writingRules')}
                        </span>
                      )}
                      {!skill.protected && skill.source !== null && !isLibraryCopy(skill) && (
                        <span className="inline-flex w-fit shrink-0 items-center rounded-full border border-border px-2 py-0.5 text-label-sm text-foreground/80" title={t('specs.skills.page.builtinHint')} data-skill-builtin="">
                          {t('specs.skills.page.builtin')}
                        </span>
                      )}
                      {isLibraryCopy(skill) && (
                        <span className="inline-flex w-fit shrink-0 items-center rounded-full border border-border px-2 py-0.5 text-label-sm text-foreground/80" title={t('specs.skills.page.libraryHint')} data-skill-library="">
                          {t('specs.skills.page.library')}
                        </span>
                      )}
                    </div>
                    <span className="break-all font-mono text-caption text-muted-foreground">{skillFilePath(skill.name)}</span>
                    {skill.library !== null && (
                      <p className="text-label-sm text-foreground/80" data-skill-library-source={skill.library.skillId} data-skill-library-state={skill.library.state}>
                        <ShellLink href={librarySkillPath(orgSlug, skill.library.skillId)} className="underline underline-offset-2">
                          {t('specs.skills.page.libraryLink', { name: skill.library.name })}
                        </ShellLink>
                        {skill.library.state === 'deprecated' && <span className="text-foreground/70"> {t('specs.skills.page.libraryDeprecated')}</span>}
                      </p>
                    )}
                    {skill.description ? (
                      <p className="line-clamp-3 break-words text-label-sm text-muted-foreground" data-skill-description="">{skill.description}</p>
                    ) : (
                      <p className="text-label-sm italic text-foreground/65">{t('specs.skills.page.noDescription')}</p>
                    )}
                    {skill.rules.length > 0 && (
                      <p className="text-label-sm text-foreground/80" data-skill-rules={skill.rules.join(' ')}>
                        {t('specs.skills.page.rulesFor', { kinds: formatList(skill.rules.map((action) => t(SKILL_RULE_KEYS[action].label)), { locale }) })}
                      </p>
                    )}
                    {skill.issues.length > 0 && (
                      <ul className="flex flex-col gap-0.5 text-label-sm text-destructive" aria-label={t('specs.skills.page.issues')} data-skill-issues={skill.issues.join(' ')}>
                        {skill.issues.map((issue) => (
                          <li key={issue}>{t(SKILL_ISSUE_KEYS[issue])}</li>
                        ))}
                      </ul>
                    )}
                    {skill.protected && mayEdit && (
                      <p className="text-label-sm text-foreground/70" data-skill-protected-hint="">{t('specs.skills.page.protectedHint')}</p>
                    )}
                    {skill.newerVersion !== null && (
                      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-foreground/[0.03] p-2" data-skill-newer={skill.newerVersion}>
                        <p className="min-w-[min(12rem,100%)] flex-1 text-label-sm" role="note">{isLibraryCopy(skill) ? t('specs.skills.page.newerLibraryVersion', { version: skill.newerVersion }) : t('specs.skills.page.newerVersion', { version: skill.newerVersion })}</p>
                        {mayEdit && onUpdate && onKeep && (
                          <div className="flex flex-wrap gap-2">
                            <SecondaryButton
                              onClick={() => onUpdate(skill)}
                              disabled={keeping === skill.id}
                              aria-label={isLibraryCopy(skill) ? t('specs.skills.page.updateFromSourceOf', { title: skill.title }) : t('specs.skills.page.updateOf', { title: skill.title })}
                              data-skill-update=""
                            >
                              {isLibraryCopy(skill) ? t('specs.skills.page.updateFromSource') : t('specs.skills.page.update')}
                            </SecondaryButton>
                            {isLibraryCopy(skill) && onMerge && (
                              <SecondaryButton onClick={() => onMerge(skill)} disabled={keeping === skill.id} aria-label={t('specs.skills.page.mergeWithMineOf', { title: skill.title })} data-skill-merge="">
                                {t('specs.skills.page.mergeWithMine')}
                              </SecondaryButton>
                            )}
                            <SecondaryButton onClick={() => onKeep(skill)} disabled={keeping === skill.id} aria-disabled={keeping === skill.id} aria-label={t('specs.skills.page.keepMineOf', { title: skill.title })} data-skill-keep="">
                              {t('specs.skills.page.keepMine')}
                            </SecondaryButton>
                          </div>
                        )}
                      </div>
                    )}
                    {keepProblem?.skillId === skill.id && <SpecsProblemNotice problem={keepProblem.problem} />}
                  </div>
                  <footer className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-b-lg border-t border-border bg-sunken px-3 py-1.5 sm:px-4">
                    <span className="py-1 text-caption text-muted-foreground">
                      {t('specs.skills.page.updated')} <time dateTime={skill.updatedAt}>{relativeTime(skill.updatedAt, now, locale) ?? ''}</time>
                    </span>
                    {mayEdit && (
                      <div className="flex min-w-0 flex-wrap gap-1">
                        {libraryOn && onPublish && (
                          <button type="button" className={SKILL_ACTION} onClick={() => onPublish(skill)} aria-label={t('specs.skills.page.publishOf', { title: skill.title })} data-publish-skill="">
                            <Share2 aria-hidden="true" className="size-3.5 shrink-0" />
                            {t('specs.skills.page.publish')}
                          </button>
                        )}
                        <button type="button" className={SKILL_ACTION} onClick={() => onRename(skill)} aria-label={t('specs.skills.page.renameOf', { title: skill.title })} data-rename-skill="">
                          <Pencil aria-hidden="true" className="size-3.5 shrink-0" />
                          {t('specs.skills.page.rename')}
                        </button>
                        {!skill.protected && (
                          <button type="button" className={SKILL_ACTION} onClick={() => onDelete(skill)} aria-label={t('specs.skills.page.deleteOf', { title: skill.title })} data-delete-skill="">
                            <Trash2 aria-hidden="true" className="size-3.5 shrink-0" />
                            {t('specs.skills.page.delete')}
                          </button>
                        )}
                      </div>
                    )}
                  </footer>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
      {state.error !== null && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={onRetry} />}
    </div>
  )
}

type Dialog =
  | { kind: 'new' }
  | { kind: 'upload' }
  | { kind: 'rename'; skill: SkillSummary }
  | { kind: 'delete'; skill: SkillSummary }
  | { kind: 'addBuiltin' }
  | { kind: 'update'; skill: SkillSummary }
  | { kind: 'publish'; skill: SkillSummary }
  | { kind: 'addLibrary' }
  | { kind: 'merge'; skill: SkillSummary }
  | null

/** Why **Keep mine** was refused, in the words of the page. */
class KeepRefused extends Error {
  constructor(readonly problem: SpecsProblem) {
    super(problem.key)
  }
}
const keepProblemOf = (error: unknown): SpecsProblem => (error instanceof KeepRefused ? error.problem : specsProblem(error))

function SkillsView({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [state, setState] = useState<SkillListState>({ status: 'loading' })
  const [dialog, setDialog] = useState<Dialog>(null)
  const [keeping, setKeeping] = useState<string | null>(null)
  const [keepProblem, setKeepProblem] = useState<{ skillId: string; problem: SpecsProblem } | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const libraryOn = useFlag('specs.skills_library', org.orgId)
  const isNew = useNewScreens()
  const [shown, show] = useSkillsShown(org.slug, project.key)
  const { state: numbers, reload: readNumbers } = useSkillUses(client, org.orgId, project.id, isNew)
  const round = useRef(0)
  const mounted = useRef(true)

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const list = await client.call('specs.skills.list', { params: { orgId: org.orgId, projectId: project.id } })
        if (mine === round.current && mounted.current) setState({ status: 'ready', items: list.items, error: null })
      } catch (error) {
        if (mine !== round.current || !mounted.current) return
        setState((prev) => (quiet && prev.status === 'ready' ? { ...prev, error } : { status: 'error', error }))
      }
    },
    [client, org.orgId, project.id],
  )

  useEffect(() => {
    mounted.current = true
    void load(false)
    return () => {
      mounted.current = false
    }
  }, [load])
  const refresh = () => {
    void load(true)
    if (isNew) readNumbers()
  }
  useProjectEvents(org.orgId, project.id, refresh)
  usePeriodicRefresh(refresh, SKILLS_REFRESH_MS)

  /** Keep mine; the list is read again either way. What was kept or updated meanwhile (another tab, another person) is no refusal. */
  const keepMine = async (skill: SkillSummary) => {
    if (skill.newerVersion === null) return
    setSaid(null)
    const library = isLibraryCopy(skill)
    try {
      const params = { orgId: org.orgId, projectId: project.id, documentId: skill.id }
      if (library) await client.call('specs.skills.keepLibrary', { params, body: { version: skill.newerVersion } })
      else await client.call('specs.skills.keepBuiltin', { params, body: { version: skill.newerVersion } })
      if (mounted.current) setSaid(library ? t('specs.skills.page.keptLibrary') : t('specs.skills.page.kept'))
    } catch (error) {
      const problem = library ? libraryCopyProblem(error) : skillProblem(error)
      if (!problem.gone && codeOf(error) !== 'skill_up_to_date') throw new KeepRefused(problem)
    } finally {
      void load(true)
    }
  }
  // the screens of before: at once, one request a skill at a time
  const keep = async (skill: SkillSummary) => {
    if (keeping !== null) return
    setKeeping(skill.id)
    setKeepProblem(null)
    try {
      await keepMine(skill)
    } catch (error) {
      if (mounted.current) setKeepProblem({ skillId: skill.id, problem: keepProblemOf(error) })
    } finally {
      if (mounted.current) setKeeping(null)
    }
  }

  const base = { orgId: org.orgId, projectId: project.id, client, onClose: () => setDialog(null) }
  const mayCreate = projectAllows(project, 'spec.create')
  const mayEdit = projectAllows(project, 'document.edit')
  const deeds: SkillDeeds = {
    ...(mayCreate && {
      onNew: () => setDialog({ kind: 'new' }),
      onUpload: () => setDialog({ kind: 'upload' }),
      onAddBuiltin: () => setDialog({ kind: 'addBuiltin' }),
      onAddFromLibrary: libraryOn ? () => setDialog({ kind: 'addLibrary' }) : undefined,
    }),
    ...(mayEdit && {
      onRename: (skill) => setDialog({ kind: 'rename', skill }),
      onDelete: (skill) => setDialog({ kind: 'delete', skill }),
      onPublish: libraryOn ? (skill) => setDialog({ kind: 'publish', skill }) : undefined,
      onUpdate: (skill) => setDialog({ kind: 'update', skill }),
      onMerge: (skill) => setDialog({ kind: 'merge', skill }),
      onKeep: keepMine,
    }),
  }
  // HLP-3: a project without a skill of its own gets another beginning, unless its skills are used all the same, which only the numbers know
  const items = state.status === 'ready' ? state.items : null
  const bare = items !== null && isBare(items, numbers.uses)
  const isWaiting = state.status === 'loading' || (items !== null && items.length > 0 && !isBegun(items) && numbers.status === 'loading')
  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="skills"
      word="skill"
      title={t('specs.skills.page.title')}
      bar={isNew ? <SkillsBar org={org} project={project} count={items === null ? null : items.length} deeds={deeds} isBare={bare} /> : undefined}
    >
      {isNew && <ProposalsBox org={org} project={project} client={client} onDecided={() => void load(true)} className="mb-4 sm:mb-5" />}
      {isNew && isWaiting && <SkeletonRows rows={12} label={t('specs.skills.page.loading')} />}
      {isNew && state.status !== 'loading' && state.error !== null && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load(false)} />}
      {isNew && items !== null && !isWaiting && <SkillsHome org={org} project={project} items={items} isBare={bare} numbers={numbers} onReadNumbers={readNumbers} shown={shown} onShow={show} deeds={deeds} keepProblemOf={keepProblemOf} />}
      {!isNew && (
        <SkillLists
          orgSlug={org.slug}
          projectKey={project.key}
          state={state}
          now={serverNow()}
          mayCreate={mayCreate}
          mayEdit={mayEdit}
          onNew={() => setDialog({ kind: 'new' })}
          onUpload={() => setDialog({ kind: 'upload' })}
          onRename={(skill) => setDialog({ kind: 'rename', skill })}
          onDelete={(skill) => setDialog({ kind: 'delete', skill })}
          onRetry={() => void load(false)}
          onAddBuiltin={() => setDialog({ kind: 'addBuiltin' })}
          onUpdate={(skill) => setDialog({ kind: 'update', skill })}
          onKeep={(skill) => void keep(skill)}
          libraryOn={libraryOn}
          onPublish={(skill) => setDialog({ kind: 'publish', skill })}
          onAddFromLibrary={() => setDialog({ kind: 'addLibrary' })}
          onMerge={(skill) => setDialog({ kind: 'merge', skill })}
          keeping={keeping}
          keepProblem={keepProblem}
        />
      )}
      {said !== null && (
        <p className="mt-3 text-label-sm text-foreground/70" role="status" data-skills-said="">{said}</p>
      )}
      {projectAllows(project, 'project.manage') && <SkillRatingsSection client={client} orgId={org.orgId} projectId={project.id} />}
      {dialog?.kind === 'new' && (
        <NewSkillDialog
          {...base}
          onCreated={(doc) => {
            setDialog(null)
            navigateShell(skillPath(org.slug, project.key, doc.name))
          }}
        />
      )}
      {dialog?.kind === 'upload' && <UploadSkillsDialog {...base} skillHref={(name) => skillPath(org.slug, project.key, name)} onUploaded={() => void load(true)} />}
      {dialog?.kind === 'rename' && (
        <RenameSkillDialog
          {...base}
          skill={dialog.skill}
          onRenamed={() => {
            setDialog(null)
            void load(true)
          }}
        />
      )}
      {dialog?.kind === 'addBuiltin' && <AddBuiltinSkillDialog {...base} onAdded={() => void load(true)} />}
      {dialog?.kind === 'addLibrary' && <AddLibrarySkillDialog {...base} libraryHref={skillsLibraryPath(org.slug)} onAdded={() => void load(true)} />}
      {dialog?.kind === 'publish' && <PublishSkillDialog {...base} skill={dialog.skill} libraryHref={(skillId) => librarySkillPath(org.slug, skillId)} onPublished={() => void load(true)} />}
      {dialog?.kind === 'merge' && (
        <MergeLibrarySkillDialog
          {...base}
          skill={dialog.skill}
          skillHref={skillPath(org.slug, project.key, dialog.skill.name)}
          onMerged={(result) => {
            if (!result) setDialog(null)
            void load(true)
          }}
        />
      )}
      {dialog?.kind === 'update' && (
        <UpdateBuiltinSkillDialog
          {...base}
          skill={(state.status === 'ready' ? state.items.find((item) => item.id === dialog.skill.id) : undefined) ?? dialog.skill}
          onStale={() => void load(true)}
          onUpdated={(skill) => {
            setDialog(null)
            if (skill) setSaid(t('specs.skills.page.updatedTo', { version: skill.sourceVersion ?? 0 }))
            void load(true)
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <DeleteSkillDialog
          {...base}
          skill={dialog.skill}
          onDeleted={() => {
            setDialog(null)
            void load(true)
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function SkillsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <SkillsView key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
