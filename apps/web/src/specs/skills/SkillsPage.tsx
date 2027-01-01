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
 * QAL (#1865): **Bring skills up to date** (`BringUpToDate.tsx`) does both for every copy that nobody changed and every skill the project never
 * had, in one press; a notice above the list says how many there are.
 *
 * SSK-4: sharing through the organisation's Skills Library (while its kill switch is on). People allowed `document.edit`
 * get **Publish** on each skill (a version of a Specs agent skill of the library, after a question); people allowed
 * `spec.create` get **Add from library** (the library's approved Specs agent skills the project lacks). A copy, or the
 * skill that was published, carries a "Library" badge and links to its library page; when the library has a newer
 * approved version, people allowed `document.edit` get **Update from source**, **Merge with mine** (the differences as
 * the agent's suggestions, after a question) and **Keep mine**.
 *
 * LRN-2: the list is `SkillsHome.tsx`: one line for each skill, and how often it is used.
 *
 * LRN-5: what **Improve our skills** proposes stands above the list, as on **Automations**.
 *
 * The list is read again when SPC-02's project event stream says something changed, and every minute. A failure
 * reading it shows the Specs sentence with Retry; a quiet read that fails keeps the list and says so under it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type BuiltinSkillSummary, type SkillSummary, type SpecProjectDetail } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { formatNumber } from '../../format'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { codeOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { useWayFromHere } from '../../shell/router'
import { useKeptRoom } from '../components/kept-room'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { ProposalsBox } from '../automations/ProposalsBox'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { librarySkillPath, skillPath, skillsLibraryPath } from '../paths'
import { projectAllows } from '../permissions'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { BehindNotice, BringUpToDateDialog, skillsBehind, type SkillsBehind } from './BringUpToDate'
import { SkillRatingsSection } from './SkillRatings'
import { AddBuiltinSkillDialog, AddLibrarySkillDialog, DeleteSkillDialog, MergeLibrarySkillDialog, NewSkillDialog, PublishSkillDialog, RenameSkillDialog, UpdateBuiltinSkillDialog, UploadSkillsDialog } from './SkillDialogs'
import { SkillsBar, SkillsHome, useSkillsShown, type SkillDeeds } from './SkillsHome'
import { isLibraryCopy, libraryCopyProblem, skillProblem } from './skills-model'
import { useSkillUses } from './use-skill-uses'

/** How often an open Skills tab reads its list again when no event came. */
export const SKILLS_REFRESH_MS = 60_000


export type SkillListState = { status: 'loading' } | { status: 'ready'; items: SkillSummary[]; error: unknown } | { status: 'error'; error: unknown }

type Dialog =
  | { kind: 'new' }
  | { kind: 'upload' }
  | { kind: 'rename'; skill: SkillSummary }
  | { kind: 'delete'; skill: SkillSummary }
  | { kind: 'addBuiltin' }
  | { kind: 'bring'; behind: SkillsBehind }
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
  const { t, i18n } = useTranslation()
  const leadOn = useWayFromHere()
  const locale = i18n.language || 'en'
  const [state, setState] = useState<SkillListState>({ status: 'loading' })
  const [missing, setMissing] = useState<readonly BuiltinSkillSummary[]>([])
  const [dialog, setDialog] = useState<Dialog>(null)
  const [said, setSaid] = useState<string | null>(null)
  /** What the press on the notice did: it is said where the notice stood, in sight above the long list. */
  const [brought, setBrought] = useState<string | null>(null)
  const libraryOn = useFlag('specs.skills_library', org.orgId)
  const [shown, show] = useSkillsShown(org.slug, project.key)
  const { state: numbers, reload: readNumbers } = useSkillUses(client, org.orgId, project.id)
  const mayCreate = projectAllows(project, 'spec.create')
  const mayEdit = projectAllows(project, 'document.edit')
  const mayBring = mayCreate && mayEdit
  const round = useRef(0)
  const mounted = useRef(true)

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const params = { orgId: org.orgId, projectId: project.id }
        // the skills that the project lacks only add a notice: without them the list is there all the same
        const [list, lacks] = await Promise.all([client.call('specs.skills.list', { params }), mayBring ? client.call('specs.skills.builtinList', { params }).catch(() => null) : null])
        if (mine !== round.current || !mounted.current) return
        if (lacks) setMissing(lacks.items)
        setState({ status: 'ready', items: list.items, error: null })
      } catch (error) {
        if (mine !== round.current || !mounted.current) return
        setState((prev) => (quiet && prev.status === 'ready' ? { ...prev, error } : { status: 'error', error }))
      }
    },
    [client, org.orgId, project.id, mayBring],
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
    readNumbers()
  }
  useProjectEvents(org.orgId, project.id, refresh)
  usePeriodicRefresh(refresh, SKILLS_REFRESH_MS)

  /** Keep mine; the list is read again either way. What was kept or updated meanwhile (another tab, another person) is no refusal. */
  const keepMine = async (skill: SkillSummary) => {
    if (skill.newerVersion === null) return
    setSaid(null)
    setBrought(null)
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

  const base = { orgId: org.orgId, projectId: project.id, client, onClose: () => setDialog(null) }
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
  const items = state.status === 'ready' ? state.items : null
  const behind = mayBring && items !== null && items.length > 0 ? skillsBehind(items, missing) : null
  const lists = useRef<HTMLDivElement>(null)
  useKeptRoom(lists, `skills:${project.id}`, state.status === 'loading')
  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="skills"
      word="skill"
      title={t('specs.skills.page.title')}
      bar={<SkillsBar org={org} project={project} items={items} deeds={deeds} />}
    >
      <ProposalsBox org={org} project={project} client={client} onDecided={() => void load(true)} className="mb-4 sm:mb-5" />
      <div ref={lists} className="min-w-0">
        {state.status === 'loading' && <SkeletonRows rows={12} label={t('specs.skills.page.loading')} />}
        {state.status !== 'loading' && state.error !== null && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load(false)} />}
        {brought !== null && <p className="mb-3 text-label-sm" role="status" data-skills-brought="">{brought}</p>}
        {behind && <BehindNotice projectId={project.id} behind={behind} onLook={() => { setSaid(null); setBrought(null); setDialog({ kind: 'bring', behind }) }} />}
        {items !== null && <SkillsHome org={org} project={project} items={items} numbers={numbers} onReadNumbers={readNumbers} shown={shown} onShow={show} deeds={deeds} keepProblemOf={keepProblemOf} />}
      </div>
      {said !== null && (
        <p className="mt-3 text-label-sm text-foreground/70" role="status" data-press-result="" data-skills-said="">{said}</p>
      )}
      {/* under the list: before its answer the section would stand high on the page, and be pushed far down by it */}
      {state.status !== 'loading' && projectAllows(project, 'project.manage') && <SkillRatingsSection client={client} orgId={org.orgId} projectId={project.id} />}
      {dialog?.kind === 'new' && (
        <NewSkillDialog
          {...base}
          onCreated={(doc) => {
            setDialog(null)
            leadOn(skillPath(org.slug, project.key, doc.name))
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
      {dialog?.kind === 'bring' && (
        <BringUpToDateDialog
          {...base}
          behind={dialog.behind}
          onRefused={() => void load(true)}
          onDone={({ updated, added, left }) => {
            setDialog(null)
            const words = [
              updated > 0 && t('specs.skills.behind.doneUpdated', { count: updated, shown: formatNumber(updated, { locale }) }),
              added > 0 && t('specs.skills.behind.doneAdded', { count: added, shown: formatNumber(added, { locale }) }),
              left > 0 && t('specs.skills.behind.doneLeft', { count: left, shown: formatNumber(left, { locale }) }),
            ]
            setBrought(words.filter(Boolean).join(' '))
            refresh()
          }}
        />
      )}
      {dialog?.kind === 'addLibrary' && <AddLibrarySkillDialog {...base} libraryHref={skillsLibraryPath(org.slug, 'specs_agent')} onAdded={() => void load(true)} />}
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
