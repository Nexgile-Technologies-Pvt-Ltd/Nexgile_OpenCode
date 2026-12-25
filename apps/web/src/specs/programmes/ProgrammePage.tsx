/**
 * The projects of a programme, `/o/:orgSlug/specs/:programmeKey/programme` (SGN-4). Everybody with a role on the
 * programme sees which projects are in it. A project they have a role on is a link; of another they read the name and
 * whether its people publish its numbers, and nothing else. The programme's Owners and Admins take projects in and out.
 */
import { SPECS_PANEL } from '../components/specs-styles'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, Eye, EyeOff, Network, Plus } from 'lucide-react'
import type { Programme, ProgrammeProject } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { nameProps } from '../../shell/display'
import { platform } from '../../shell/platform'
import { useShellHash } from '../../shell/router'
import { KeyBadge, RoleBadge, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectPath } from '../paths'
import { PROJECT_NAME_MAX } from '../project-form'
import { AddProjectsDialog } from './AddProjectsDialog'
import { programmeProblem } from './model'
import { ProgrammeFrame, type ProgrammePlace } from './ProgrammeFrame'

/** Where a weekly page links to (`#project-<id>`): the row of that project. */
export const projectAnchor = (id: string) => `project-${id}`

function ProjectState({ project: p }: { project: ProgrammeProject }) {
  const { t } = useTranslation()
  const [Icon, key, state] = p.archived ? ([Archive, 'specs.programmes.state.archived', 'archived'] as const) : p.publishes ? ([Eye, 'specs.programmes.state.publishes', 'publishes'] as const) : ([EyeOff, 'specs.programmes.state.private', 'private'] as const)
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-label-sm" data-programme-state={state}>
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0">{t(key)}</span>
    </span>
  )
}

export function ProgrammeProjects({ programme, orgSlug, onAdd, onRemove }: { programme: Programme; orgSlug: string; onAdd(): void; onRemove(project: ProgrammeProject): void }) {
  const { t } = useTranslation()
  const { projects, mayManage } = programme
  const addButton = mayManage && (
    <PrimaryButton className="min-h-10 gap-2" onClick={onAdd} data-programme-add="">
      <Plus aria-hidden="true" className="size-4 shrink-0" />
      {t('specs.programmes.add.open')}
    </PrimaryButton>
  )
  if (projects.length === 0) {
    return (
      <ProjectEmpty icon={Network} data-programme-empty="">
        <div className="flex flex-col items-center gap-4">
          <p>{t(mayManage ? 'specs.programmes.page.emptyManage' : 'specs.programmes.page.empty')}</p>
          {addButton}
        </div>
      </ProjectEmpty>
    )
  }
  return (
    <section aria-labelledby="programme-projects-heading" className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="programme-projects-heading" className="text-label-lg font-semibold">{t('specs.programmes.page.projects')}</h2>
          <p className="max-w-2xl text-label-sm text-muted-foreground">{t('specs.programmes.page.intro')}</p>
        </div>
        {addButton}
      </div>
      <ul className={`divide-y divide-border ${SPECS_PANEL}`} data-programme-projects={projects.length}>
        {projects.map(p => (
          <li key={p.id} id={projectAnchor(p.id)} tabIndex={-1} className="flex min-w-0 scroll-mt-24 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 outline-none target:bg-accent-tint focus:bg-accent-tint md:px-5" data-programme-project={p.id}>
            <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-2">
              {p.key ? (
                <ShellLink href={projectPath(orgSlug, p.key)} className="min-w-0 text-label font-semibold underline-offset-4 wrap-anywhere hover:text-accent hover:underline" data-programme-project-link="">
                  <span {...nameProps(p.name, PROJECT_NAME_MAX)} />
                </ShellLink>
              ) : (
                <span className="min-w-0 text-label font-semibold wrap-anywhere" {...nameProps(p.name, PROJECT_NAME_MAX)} />
              )}
              {p.key && <KeyBadge projectKey={p.key} />}
              {p.myRole ? <RoleBadge role={p.myRole} /> : !p.archived && <span className="text-label-sm text-foreground/70" data-programme-no-role="">{t('specs.programmes.page.noRole')}</span>}
            </div>
            <ProjectState project={p} />
            {mayManage && (
              <DangerButton className="min-h-9" onClick={() => onRemove(p)} aria-label={t('specs.programmes.remove.of', { name: p.name })} data-programme-remove="">
                {t('specs.programmes.remove.open')}
              </DangerButton>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

export default function ProgrammePage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <ProgrammeFrame projectKey={projectKey} client={client} current="projects" render={place => <ProgrammeOf {...place} client={client} />} />
}

function ProgrammeOf({ org, project, client }: ProgrammePlace & { client: SpecsClient }) {
  const { t } = useTranslation()
  const read = useCallback(() => client.call('specs.programmes.get', { params: { orgId: org.orgId, programmeId: project.id } }), [client, org.orgId, project.id])
  const { state, reload } = useQuietRead<Programme>(read, org.orgId, project.id)
  const [changed, setChanged] = useState<Programme | null>(null)
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<ProgrammeProject | null>(null)
  // what the dialog's calls answered shows until the page has read the programme again
  const programme = changed ?? (state.status === 'ready' ? state.value : null)
  const again = async (quiet = true) => {
    await reload(quiet)
    setChanged(null)
  }
  // the page of a week links to a project's row, which is there only once the programme was read
  const hash = useShellHash()
  const shown = programme !== null
  useEffect(() => {
    if (!shown || !hash) return
    const row = document.getElementById(hash.slice(1))
    row?.scrollIntoView({ block: 'center' })
    row?.focus({ preventScroll: true })
  }, [hash, shown])
  return (
    <>
      <div className="flex min-w-0 flex-col gap-4" data-programme-page={project.key}>
        {state.status === 'loading' && <SkeletonRows rows={3} label={t('specs.programmes.page.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={programmeProblem(state.error)} onRetry={() => void reload(false)} />}
        {programme && <ProgrammeProjects programme={programme} orgSlug={org.slug} onAdd={() => setAdding(true)} onRemove={setRemoving} />}
      </div>
      {adding && programme && (
        <AddProjectsDialog
          org={org}
          programme={programme}
          client={client}
          onChanged={setChanged}
          onClose={() => {
            setAdding(false)
            void again()
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          name="programme-remove"
          danger
          title={t('specs.programmes.remove.title', { name: removing.name })}
          description={<p>{t('specs.programmes.remove.description')}</p>}
          confirmLabel={t('specs.programmes.remove.confirm')}
          busyLabel={t('specs.programmes.remove.busy')}
          describe={programmeProblem}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            let there = true
            try {
              await client.call('specs.programmes.removeProject', { params: { orgId: org.orgId, programmeId: project.id, projectId: removing.id } })
            } catch (error) {
              // somebody else took it out meanwhile, which is what was wanted, or the programme itself is gone
              if (!programmeProblem(error).gone) throw error
              there = false
            }
            setRemoving(null)
            await again(there)
          }}
        />
      )}
    </>
  )
}
