/**
 * The organisation's lists of controls, `/o/:orgSlug/specs/regulations` (SCP-7): a standard that holds for many projects
 * is kept here once, and each project that uses it has answers, requirements and proofs of its own. Every member reads the
 * lists with the state of each control; Owners and Admins make, change and delete them and answer for all projects.
 * `?list=` opens one, on its matrix.
 */
import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DemandList, OrgControlList } from '@nexgile/platform-client'
import { ClipboardList } from 'lucide-react'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useWayFromHere, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { useShellTitle } from '../../shell/titles'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL, SpecsScreen } from '../components/SpecsScreen'
import { NewListDialog } from '../demands/ListDialogs'
import { ListBadges } from '../demands/ListOverview'
import type { ListPerson } from '../demands/ListPeople'
import { demandsHref, demandsProblem, placeOf, placeSearch } from '../demands/model'
import { OneList } from '../demands/OneList'
import type { DemandsClient } from '../demands/parts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { orgControlsPath } from '../paths'

export default function OrgControlsPage({ client = platform }: { client?: DemandsClient }) {
  const { t } = useTranslation()
  const leadOn = useWayFromHere()
  const id = useId()
  const org = useCurrentOrg()
  useShellTitle('specs.controls.org.title')
  const { list: listId } = placeOf(useShellSearch())
  const user = useSession().session?.user
  const me = useMemo((): ListPerson | null => (user ? { userId: user.id, name: user.displayName ?? user.email } : null), [user])
  const read = useCallback(() => client.call('specs.controlLists.list', { params: { orgId: org.orgId } }), [client, org.orgId])
  const { state, reload } = useQuietRead(read, org.orgId, null)
  const [isMaking, setMaking] = useState(false)
  const path = orgControlsPath(org.slug)
  const value = state.status === 'ready' ? state.value : null
  const found = value?.items.find((l) => l.list.id === listId) ?? null
  const mayEdit = value !== null && value.enabled && value.mayEdit
  return (
    <SpecsScreen orgSlug={org.slug} title={t('specs.controls.org.title')} description={t('specs.controls.org.intro')} data-org-controls="">
      {value && !value.enabled && <Notice tone="info">{t('specs.controls.errors.turnedOff')}</Notice>}
      {state.status === 'loading' && <SkeletonRows rows={3} label={t('specs.demands.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={demandsProblem(state.error)} onRetry={() => void reload(false)} />}
      {value && listId === null && (
        <section className="flex min-w-0 flex-col gap-4" aria-labelledby={`${id}-title`}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <h2 id={`${id}-title`} className="text-lg font-semibold tracking-tight">{t('specs.controls.org.lists')}</h2>
            {mayEdit && <PrimaryButton onClick={() => setMaking(true)} data-org-list-new="">{t('specs.demands.new.button')}</PrimaryButton>}
          </div>
          <OrgLists items={value.items} orgSlug={org.slug} mayEdit={mayEdit} labelledBy={`${id}-title`} />
        </section>
      )}
      {value && listId !== null && found === null && (
        <ProjectEmpty icon={ClipboardList} data-demand-list-gone="">
          <p className="text-label-sm">{t('specs.demands.list.gone')}</p>
          <ShellLink href={path} className="text-label-sm font-medium underline underline-offset-2">{t('specs.demands.list.all')}</ShellLink>
        </ProjectEmpty>
      )}
      {found && value?.projectId && (
        <OneList key={found.list.id} org={org} at={{ projectId: value.projectId, projectKey: null, path }} client={client} list={found.list} me={me} mayEdit={mayEdit} mayManage={mayEdit} mayLimit={false} isControls reload={() => reload(true)} />
      )}
      {isMaking && me !== null && (
        <NewListDialog
          client={client}
          orgId={org.orgId}
          projectId={null}
          me={me}
          onClose={() => setMaking(false)}
          onMade={async (made: DemandList) => {
            // read first, so that the address of the new list finds it
            await reload(true)
            setMaking(false)
            leadOn(`${path}${placeSearch({ list: made.id })}`)
          }}
        />
      )}
    </SpecsScreen>
  )
}

/** The lists, each with the projects that use it. */
export function OrgLists({ items, orgSlug, mayEdit, labelledBy }: { items: readonly OrgControlList[]; orgSlug: string; mayEdit: boolean; labelledBy: string }) {
  const { t } = useTranslation()
  if (items.length === 0) return <ProjectEmpty icon={ClipboardList} data-org-lists-empty=""><p className="text-label-sm text-muted-foreground">{t(mayEdit ? 'specs.controls.org.emptyWriter' : 'specs.controls.org.empty')}</p></ProjectEmpty>
  return (
    <ul className={`${SPECS_PANEL} divide-y divide-border`} aria-labelledby={labelledBy} data-org-lists={items.length}>
      {items.map(({ list, projects, projectCount }) => {
        const hidden = projectCount - projects.length
        return (
          <li key={list.id} className="flex min-w-0 flex-col gap-1.5 px-4 py-4 text-label-sm sm:px-5" data-org-list={list.id}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <ShellLink href={`${orgControlsPath(orgSlug)}${placeSearch({ list: list.id, view: 'matrix' })}`} className="min-w-0 text-label font-semibold wrap-anywhere underline-offset-2 hover:underline" data-org-list-link=""><span dir="auto">{list.name}</span></ShellLink>
              {/* each of them is the organisation's */}
              <ListBadges list={{ ...list, isOrganisations: false }} />
            </div>
            <p className="text-foreground/70">{t('specs.controls.org.controls', { count: list.counts.listed })}</p>
            {projectCount === 0 ? (
              <p className="text-foreground/70">{t('specs.controls.org.unused')}</p>
            ) : (
              <p className="min-w-0 wrap-anywhere text-foreground/70" data-org-list-projects={projectCount}>
                {t('specs.controls.org.usedBy')}{' '}
                {projects.map((p, i) => <span key={p.id}>{i > 0 && ', '}<ShellLink href={demandsHref(orgSlug, p.key, { list: list.id, view: 'matrix' })} className="underline underline-offset-2"><span dir="auto">{p.name}</span></ShellLink></span>)}
                {hidden > 0 && `${projects.length > 0 ? ', ' : ''}${t('specs.controls.org.others', { count: hidden })}`}
              </p>
            )}
          </li>
        )
      })}
    </ul>
  )
}
