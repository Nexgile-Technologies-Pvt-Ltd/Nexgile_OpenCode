/**
 * One request between projects, `/o/:orgSlug/specs/:projectKey/requests/:requestId` (SGN-5), as the project in the
 * address sees it: what is needed and by when, where it stands, and of the other project its name and the key of its
 * work item. The project that sent it edits and withdraws; the one that got it accepts, refuses and changes the date.
 *
 * The page reads the request again on each event of the project (the other side answered, a date moved) and after its
 * own changes. A request that is gone, or of two other projects, is WEB-01's not-found page.
 */
import { useCallback, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectRequest, ProjectRequestAct, SpecProjectDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL, SPECS_SECTION } from '../components/specs-styles'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { sendUnlessSo } from '../hooks/already-so'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { projectPath, projectRequestsPath, specPath, workItemPath } from '../paths'
import { dayWords } from '../urgent/model'
import { AcceptDialog, MoveDialog, RefuseDialog, WithdrawDialog } from './AnswerDialogs'
import { EditRequestDialog } from './AskProject'
import { requestProblem, SIDE_KEYS, todayOf, viewSearch } from './model'
import { RequestState, RequestWarnings } from './parts'

const ACT_KEYS: Readonly<Record<ProjectRequestAct, string>> = {
  accept: 'specs.projectRequests.accept.open',
  refuse: 'specs.projectRequests.refuse.open',
  move: 'specs.projectRequests.move.open',
  edit: 'specs.projectRequests.edit.open',
  withdraw: 'specs.projectRequests.withdraw.open',
}

/** What one side reads of a request, and the buttons for what the person may do now. */
export function RequestView({ request: r, orgSlug, projectKey, now, onAct }: { request: ProjectRequest; orgSlug: string; projectKey: string; now: number; onAct(act: ProjectRequestAct): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const asked = r.side === 'asked'
  const when = (value: string) => <time dateTime={value} title={value}>{relativeTime(value, now, i18n.language) ?? ''}</time>
  const fact = (label: string, value: ReactNode) => (
    <>
      <dt className="text-foreground/70">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{value}</dd>
    </>
  )
  const person = r.by && <span {...nameProps(r.by.displayName ?? t('specs.members.unnamed'), 80)} data-request-by={r.by.userId} />
  // the other project and its work item are links for people with a role there
  const link = 'underline underline-offset-2'
  const name = <span {...nameProps(r.project.name, 120)} data-request-project={r.project.key ?? ''} />
  const project = r.project.key ? <ShellLink href={projectPath(orgSlug, r.project.key)} className={link}>{name}</ShellLink> : name
  const theirItem = <span className="font-mono" data-request-their-item="">{r.otherItemKey}</span>
  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]" data-request={r.key} data-request-version={r.version}>
      <div className="flex min-w-0 flex-col gap-4 max-lg:order-2">
        <section aria-labelledby={`${id}-need`} className={SPECS_SECTION}>
          <h2 id={`${id}-need`} className="text-label-lg font-semibold">{t('specs.projectRequests.field.need')}</h2>
          <p className="max-w-3xl whitespace-pre-line text-label-sm wrap-anywhere" data-request-need-text="">{r.need}</p>
        </section>
        {r.reason !== null && (
          <section aria-labelledby={`${id}-reason`} className={SPECS_SECTION}>
            <h2 id={`${id}-reason`} className="text-label-lg font-semibold">{t('specs.projectRequests.field.reason')}</h2>
            <p className="max-w-3xl whitespace-pre-line text-label-sm wrap-anywhere" data-request-reason-text="">{r.reason}</p>
          </section>
        )}
        {r.allowed.length > 0 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('specs.projectRequests.actions')}>
            {r.allowed.map(act => act === 'accept'
              ? <PrimaryButton key={act} onClick={() => onAct(act)} data-request-act={act}>{t(ACT_KEYS[act])}</PrimaryButton>
              : <SecondaryButton key={act} onClick={() => onAct(act)} data-request-act={act}>{t(ACT_KEYS[act])}</SecondaryButton>)}
          </div>
        )}
      </div>
      <section aria-label={t('specs.projectRequests.facts')} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`}>
        <RequestState state={r.state} />
        <RequestWarnings warnings={r.warnings} />
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-label-sm">
          {fact(t(asked ? 'specs.projectRequests.field.toProject' : 'specs.projectRequests.field.fromProject'), project)}
          {fact(t('specs.projectRequests.field.neededBy'), <time dateTime={r.neededBy} data-request-needed={r.neededBy}>{dayWords(r.neededBy, i18n.language)}</time>)}
          {r.acceptedFor && fact(t('specs.projectRequests.field.promised'), <time dateTime={r.acceptedFor} data-request-promised={r.acceptedFor}>{dayWords(r.acceptedFor, i18n.language)}</time>)}
          {r.item && fact(t('specs.projectRequests.field.ourItem'), <ShellLink href={workItemPath(orgSlug, projectKey, r.item.key)} className={link} data-request-our-item={r.item.key}><span className="font-mono">{r.item.key}</span> <span {...nameProps(r.item.title, 200)} /></ShellLink>)}
          {r.spec && fact(t('specs.projectRequests.field.spec'), <ShellLink href={specPath(orgSlug, projectKey, r.spec.slug)} className={link} data-request-spec={r.spec.slug}><span {...nameProps(r.spec.title, 200)} /></ShellLink>)}
          {r.otherItemKey && fact(t('specs.projectRequests.field.theirItem'), r.project.key ? <ShellLink href={workItemPath(orgSlug, r.project.key, r.otherItemKey)} className={link}>{theirItem}</ShellLink> : theirItem)}
          {fact(t('specs.projectRequests.field.sent'), when(r.sentAt))}
          {asked && person && fact(t('specs.projectRequests.field.sentBy'), person)}
          {r.answeredAt && fact(t('specs.projectRequests.field.answered'), when(r.answeredAt))}
          {!asked && person && fact(t('specs.projectRequests.field.answeredBy'), person)}
        </dl>
      </section>
    </div>
  )
}

function RequestController({ org, project, requestId, client }: { org: CurrentOrg; project: SpecProjectDetail; requestId: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const params = { orgId: org.orgId, projectId: project.id, requestId }
  const read = useCallback(() => client.call('specs.projectRequests.get', { params: { orgId: org.orgId, projectId: project.id, requestId } }), [client, org.orgId, project.id, requestId])
  const { state, reload } = useQuietRead<ProjectRequest>(read, org.orgId, project.id)
  const [said, setSaid] = useState('')
  /** The dialog that is open. It shows what somebody changes meanwhile (`useLiveForm`, `ChangedSince`), so what it sends is about what its person sees. */
  const [open, setOpen] = useState<ProjectRequestAct | null>(null)

  /** A change made in a dialog, which shows its own refusal and closes once it went through. */
  const inDialog = async (change: () => Promise<unknown>, words: string) => {
    try {
      await change()
    } catch (error) {
      if (requestProblem(error).changed) await reload(true)
      throw error
    }
    setOpen(null)
    await reload(true)
    setSaid(words)
  }

  const found = state.status === 'error' ? requestProblem(state.error) : null
  const request = state.status === 'ready' ? state.value : null
  useShownAs(request?.id === requestId ? request.title : null)
  if (found?.gone) return <NotFoundPage />
  const today = todayOf(serverNow())
  const close = () => setOpen(null)
  const version = request?.version ?? 0
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="items" title={request ? <span {...nameProps(`${request.key} ${request.title}`, 320)} /> : t('specs.projectRequests.title')}>
      <nav aria-label={t('specs.projectRequests.backLabel')}>
        <ShellLink href={projectRequestsPath(org.slug, project.key, request ? viewSearch({ side: request.side, show: 'open' }) : '')} className="text-label-sm text-foreground/70 hover:text-accent" data-request-back="">{t(request ? SIDE_KEYS[request.side] : 'specs.projectRequests.title')}</ShellLink>
      </nav>
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.projectRequests.list.loading')} />}
      {found && <SpecsProblemNotice problem={found} onRetry={() => void reload(false)} />}
      {request && (
        <RequestView
          request={request}
          orgSlug={org.slug}
          projectKey={project.key}
          now={serverNow()}
          onAct={act => {
            setSaid('')
            setOpen(act)
          }}
        />
      )}
      <p className="sr-only" role="status" data-request-said="">{said}</p>
      {request && open === 'accept' && <AcceptDialog request={request} projectKey={project.key} today={today} onClose={close} onAccept={body => inDialog(() => client.call('specs.projectRequests.accept', { params, body: { version, ...body } }), t('specs.projectRequests.said.accepted'))} />}
      {request && open === 'refuse' && <RefuseDialog request={request} onClose={close} onRefuse={reason => inDialog(() => client.call('specs.projectRequests.refuse', { params, body: { version, reason } }), t('specs.projectRequests.said.refused'))} />}
      {request && open === 'move' && <MoveDialog request={request} today={today} onClose={close} onMove={date => inDialog(() => client.call('specs.projectRequests.move', { params, body: { version, date } }), t('specs.projectRequests.said.moved'))} />}
      {request && open === 'edit' && <EditRequestDialog request={request} today={today} onClose={close} onSave={change => inDialog(() => sendUnlessSo(change, () => client.call('specs.projectRequests.update', { params, body: { version, ...change } }), () => client.call('specs.projectRequests.get', { params })), t('specs.projectRequests.said.changed'))} />}
      {request && open === 'withdraw' && <WithdrawDialog request={request} onClose={close} onWithdraw={() => inDialog(() => client.call('specs.projectRequests.withdraw', { params, body: { version } }), t('specs.projectRequests.said.withdrawn'))} />}
    </ProjectFrame>
  )
}

export default function RequestPage({ projectKey, requestId, client = platform }: { projectKey: string; requestId: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <RequestController key={`${org.orgId}:${project.id}`} org={org} project={project} requestId={requestId} client={client} />} />
}
