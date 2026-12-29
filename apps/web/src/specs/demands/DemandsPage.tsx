/**
 * The demands of a project, `/o/:orgSlug/specs/:projectKey/demands` (SCP-1): the lists made from tenders, contracts and
 * regulations; with `?list=`, one of them.
 *
 * - **Demands**: every demand that counts, by state, kind, requirement, owner or words; a change of all ticked ones is one
 *   step, and **Undo** takes it back. A demand opens with its words, its requirements and the answer (`?demand=`).
 * - **To decide**: what the agent, the rules or a comparison of two versions found, until a person accepts or declines it.
 * - **Sections**: the source piece by piece, with the places nobody named.
 *
 * SCP-7: a regulation has the views **Matrix** and **Gaps** too, and a project can use a list that the organisation keeps
 * (`../controls`).
 *
 * SCP-2: beside the lists, `?outside=` shows what no clause of the project's contracts asks for (`OutsideView.tsx`); a list
 * can be for named people alone (`ListPeople.tsx`), and a clause of a contract says how far it is (`clause.tsx`).
 *
 * Everybody who reads the project reads them; Editors, Admins and Owners change them, and Admins and Owners delete a
 * list. The address holds the list, the view and the filters, so a copied link shows the same.
 */
import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { ClipboardList, Plus } from 'lucide-react'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ProjectEmpty } from '../components/ProjectEmpty'
import type { OwnInBar } from '../components/FrameBar'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useNewScreens } from '../hooks/useNewScreens'
import { UseListDialog } from '../controls/OrgListDialogs'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { WithProject } from '../pages/ProjectHomePage'
import { demandsPath } from '../paths'
import { NewListDialog } from './ListDialogs'
import { AllLists } from './ListOverview'
import { LimitedLists, ListPeopleDialog, type LimitedList, type ListPerson } from './ListPeople'
import { demandsHref, demandsProblem, placeOf } from './model'
import { OneList, type OneListFrame } from './OneList'
import { OutsideView } from './OutsideView'
import type { DemandsClient } from './parts'

export default function DemandsPage({ projectKey, client = platform }: { projectKey: string; client?: DemandsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Demands key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}

interface PageProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: DemandsClient
}

function Demands({ org, project, client }: PageProps) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const id = useId()
  const { list: listId, outside, type } = placeOf(useShellSearch())
  const user = useSession().session?.user
  const me = useMemo((): ListPerson | null => (user ? { userId: user.id, name: user.displayName ?? user.email } : null), [user])
  const read = useCallback(() => client.call('specs.demandLists.list', { params: { orgId: org.orgId, projectId: project.id } }), [client, org.orgId, project.id])
  const { state, reload } = useQuietRead(read, org.orgId, project.id)
  const [isMaking, setMaking] = useState(false)
  const [isChoosing, setChoosing] = useState(false)
  const [peopleOf, setPeopleOf] = useState<LimitedList | null>(null)
  const lists = state.status === 'ready' ? state.value.items : []
  const list = lists.find((l) => l.id === listId) ?? null
  const isOn = state.status === 'ready' && state.value.enabled
  const mayEdit = isOn && project.allowed.includes('document.edit')
  const mayLimit = useFlag('specs.contract_scope', org.orgId) && mayEdit
  const controlsOn = useFlag('specs.controls', org.orgId)
  const own: OwnInBar = {
    fact: t('specs.demands.fact'),
    action: mayEdit && { id: 'new', label: t('specs.demands.new.button'), icon: Plus, data: { 'data-demand-list-new': '' }, onSelect: () => setMaking(true) },
    entries: [mayEdit && controlsOn && { id: 'use', label: t('specs.controls.use.button'), icon: ClipboardList, data: { 'data-control-list-choose': '' }, onSelect: () => setChoosing(true) }],
  }
  const one = (frame?: OneListFrame) => list !== null && (
    <OneList key={list.id} org={org} at={{ projectId: project.id, projectKey: project.key, path: demandsPath(org.slug, project.key) }} client={client} list={list} me={me} mayEdit={mayEdit} mayManage={project.allowed.includes('project.manage')} mayLimit={mayLimit} isControls={controlsOn && list.kind === 'regulation'} reload={() => reload(true)} frame={frame} />
  )
  // the page of one list: its name and what is done with it are in the bar
  if (newScreens && list !== null) return one((inBar, page) => (
    <ProjectFrame orgSlug={org.slug} project={project} current="demands" title={list.name} own={inBar}>
      <div className="flex min-w-0 flex-col gap-3" data-demands="">
        {state.status === 'ready' && !state.value.enabled && <Notice tone="info">{t('specs.demands.errors.turnedOff')}</Notice>}
        {page}
      </div>
    </ProjectFrame>
  ))
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="demands" own={listId === null && outside === null ? own : undefined}>
      <div className={`flex min-w-0 flex-col ${newScreens ? 'gap-3' : 'gap-5'}`} data-demands="">
        {state.status === 'ready' && !state.value.enabled && <Notice tone="info">{t('specs.demands.errors.turnedOff')}</Notice>}
        {state.status === 'loading' && <SkeletonRows rows={3} label={t('specs.demands.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={demandsProblem(state.error)} onRetry={() => void reload(false)} />}
        {listId === null && (
          <nav aria-label={t('specs.demands.pages')}>
            <ul data-specs-segments={newScreens ? 'compact' : 'filter'} className="flex min-w-0 flex-wrap gap-1">
              {([null, outside ?? 'open'] as const).map((to) => {
                const isHere = (to === null) === (outside === null)
                return (
                  <li key={to ?? 'lists'}>
                    <ShellLink href={demandsHref(org.slug, project.key, { list: null, outside: to })} aria-current={isHere ? 'page' : undefined} className={`inline-flex ${newScreens ? 'min-h-8' : 'min-h-9'} items-center px-3 text-label-sm font-medium no-underline ${isHere ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`} data-demands-page={to === null ? 'lists' : 'outside'}>
                      {t(to === null ? 'specs.demands.lists' : 'specs.demands.outside.title')}
                    </ShellLink>
                  </li>
                )
              })}
            </ul>
          </nav>
        )}
        {listId === null && outside !== null && <OutsideView org={org} project={project} client={client} view={outside} type={type} />}
        {state.status === 'ready' && listId === null && outside === null && (
          <section className={`flex min-w-0 flex-col ${newScreens ? 'gap-3' : 'gap-5'}`} aria-labelledby={`${id}-title`}>
            {newScreens ? (
              <h2 id={`${id}-title`} className="sr-only">{t('specs.demands.title')}</h2>
            ) : (
              <div className="specs-intro flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 flex-col gap-1">
                  <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.demands.title')}</h2>
                  <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.demands.intro')}</p>
                </div>
                {mayEdit && (
                  <div className="flex min-w-0 flex-wrap gap-2 sm:shrink-0">
                    {controlsOn && <SecondaryButton onClick={() => setChoosing(true)} data-control-list-choose="">{t('specs.controls.use.button')}</SecondaryButton>}
                    <PrimaryButton onClick={() => setMaking(true)} data-demand-list-new="">{t('specs.demands.new.button')}</PrimaryButton>
                  </div>
                )}
              </div>
            )}
            <AllLists lists={lists} hasOthers={state.value.limited.length > 0} orgSlug={org.slug} projectKey={project.key} titleId={`${id}-title`} mayEdit={mayEdit} controlsOn={controlsOn} />
            <LimitedLists lists={state.value.limited} mayEdit={mayLimit} onPeople={setPeopleOf} />
          </section>
        )}
        {state.status === 'ready' && listId !== null && list === null && (
          <ProjectEmpty icon={ClipboardList} data-demand-list-gone="">
            <p className="text-label-sm">{t('specs.demands.list.gone')}</p>
            <ShellLink href={demandsPath(org.slug, project.key)} className="text-label-sm font-medium underline underline-offset-2">{t('specs.demands.list.all')}</ShellLink>
          </ProjectEmpty>
        )}
        {one()}
      </div>
      {peopleOf !== null && (
        <ListPeopleDialog
          client={client}
          orgId={org.orgId}
          projectId={project.id}
          list={(state.status === 'ready' && state.value.limited.find((one) => one.id === peopleOf.id)) || peopleOf}
          me={null}
          onStale={() => void reload(true)}
          onClose={() => setPeopleOf(null)}
          onSaved={() => {
            setPeopleOf(null)
            void reload(true)
          }}
        />
      )}
      {isChoosing && (
        <UseListDialog
          client={client}
          orgId={org.orgId}
          projectId={project.id}
          used={new Set(lists.map((l) => l.id))}
          onClose={() => setChoosing(false)}
          onUsed={async (taken) => {
            await reload(true)
            setChoosing(false)
            navigateShell(demandsHref(org.slug, project.key, { list: taken.id, view: 'matrix' }))
          }}
        />
      )}
      {isMaking && me !== null && (
        <NewListDialog
          client={client}
          orgId={org.orgId}
          projectId={project.id}
          me={me}
          onClose={() => setMaking(false)}
          onMade={async (made) => {
            // read first, so that the address of the new list finds it
            await reload(true)
            setMaking(false)
            navigateShell(demandsHref(org.slug, project.key, { list: made.id }))
          }}
        />
      )}
    </ProjectFrame>
  )
}
