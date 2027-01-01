/**
 * NXT-1: all lists of what to do in other systems, `/o/:orgSlug/specs/:projectKey/actions`, and the question that makes a new one: what
 * somebody wants to have done elsewhere, in their own words. The agent only makes the list; each entry waits for a yes.
 */
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KeyRound, ListChecks } from 'lucide-react'
import { createIdempotencyKey, OUTSIDE_ACTION_LIMITS, type OutsideListSummary, type OutsideLookBody, type SpecProjectDetail } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatDateTime } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { wayFromHere } from '../../shell/router'
import type { OwnInBar } from '../components/FrameBar'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_AREA, SPECS_LABEL, SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import { useSendOf } from '../hooks/use-send'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { outsideListPath } from '../paths'
import { Submitter } from '../submission'
import { AccountsDialog } from './AccountDialogs'
import { countWords, titleOf } from './model'
import { Chip } from './parts'
import { outsideProblem, useOutsideLists } from './use-outside-list'

function ListRow({ list, org, projectKey }: { list: OutsideListSummary; org: CurrentOrg; projectKey: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { counts } = list
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3" data-outside-list-row={list.id}>
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
        <ShellLink href={outsideListPath(org.slug, projectKey, list.id)} className={`${SPECS_LINK} w-fit max-w-full font-medium no-underline hover:underline wrap-anywhere`}><bdi>{list.title}</bdi></ShellLink>
        <p className="text-label-sm text-secondary wrap-anywhere">
          {titleOf(list, t)}{'. '}
          {list.askedBy ? t('specs.outsideActions.askedBy', { name: list.askedBy.name || t('specs.outsideActions.somebody'), when: formatDateTime(list.createdAt, { locale }) }) : formatDateTime(list.createdAt, { locale })}
        </p>
      </div>
      <Chip said={list.state === 'looking' ? { words: t('specs.outsideActions.chip.lookingFor'), tone: 'wait' } : list.state === 'failed' ? { words: t('specs.outsideActions.chip.stopped'), tone: 'bad' } : { words: countWords(counts, t, locale), tone: counts.waiting > 0 || counts.notDone > 0 ? 'wait' : counts.done > 0 ? 'good' : 'neutral' }} />
    </li>
  )
}

export function OutsideActionsOf({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const place = { orgId: org.orgId, projectId: project.id }
  const { lists, problem, more, isMore, retry } = useOutsideLists(client, place)
  const [ask, setAsk] = useState('')
  const [isTried, setTried] = useState(false)
  const [isAccounts, setAccounts] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const { busy, problem: refused, send } = useSendOf(outsideProblem, retry)
  const submitter = useMemo(() => new Submitter((body: OutsideLookBody, idempotencyKey) => client.call('specs.outsideActions.look', { params: { orgId: org.orgId, projectId: project.id }, body }, { idempotencyKey }), createIdempotencyKey), [client, org.orgId, project.id])
  const isEmpty = ask.trim() === ''
  const isLong = ask.length > OUTSIDE_ACTION_LIMITS.askChars
  const fault = isTried && isEmpty ? t('specs.outsideActions.ask.empty') : isLong ? t('specs.outsideActions.edit.tooLong', { max: OUTSIDE_ACTION_LIMITS.askChars }) : null
  const own: OwnInBar = {
    fact: t('specs.outsideActions.lists.fact'),
    entries: [{ id: 'accounts', label: t('specs.outsideActions.accounts.title'), icon: KeyRound, onSelect: () => setAccounts(true) }],
  }
  const isNothingAllowed = lists !== null && lists.kinds.length === 0
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="outsideActions" own={own}>
      <section aria-label={t('specs.outsideActions.lists.title')} className="flex min-w-0 flex-col gap-4" data-outside-lists={lists?.lists.length ?? ''}>
        {isNothingAllowed && (
          <div role="status" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-info/40 bg-info-tint px-3 py-2 text-label-sm" data-outside-nothing-allowed="">
            <p className="min-w-0 wrap-anywhere">{t(lists.canAllow ? 'specs.outsideActions.lists.nothingAllowedOwner' : 'specs.outsideActions.lists.nothingAllowed')}</p>
            {lists.canAllow && <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/connections#outside-actions`} className={`${SPECS_LINK} text-accent`}>{t('specs.outsideActions.hindered.openSettings')}</ShellLink>}
          </div>
        )}
        {lists?.canLook && !isNothingAllowed && (
          <form
            noValidate className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4`} data-outside-ask=""
            onSubmit={(event) => {
              event.preventDefault()
              setTried(true)
              if (isEmpty || isLong) return focusSoon(() => field.current)
              void send(async () => {
                const leadOn = wayFromHere()
                const made = await submitter.submit({ from: 'question', ask })
                if (made.kind === 'failed') throw made.error
                if (made.kind === 'done') leadOn(outsideListPath(org.slug, project.key, made.value.id))
              })
            }}
          >
            <label htmlFor={id} className={SPECS_LABEL}>{t('specs.outsideActions.ask.label')}</label>
            <textarea
              ref={field} id={id} name="ask" dir="auto" rows={3} className={`${SPECS_AREA} field-sizing-content max-h-72 min-h-20`} value={ask} disabled={busy} placeholder={t('specs.outsideActions.ask.example')}
              aria-invalid={fault ? true : undefined} aria-describedby={`${id}-hint${fault ? ` ${id}-fault` : ''}`} onChange={(event) => setAsk(event.target.value)}
            />
            {fault && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">{fault}</p>}
            <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('specs.outsideActions.ask.hint')}</p>
            <SpecsProblemNotice problem={refused} />
            <PrimaryButton type="submit" disabled={busy} className="self-start">{t(busy ? 'specs.outsideActions.ask.sending' : 'specs.outsideActions.ask.send')}</PrimaryButton>
          </form>
        )}
        {!lists && !problem && <SkeletonRows rows={4} label={t('specs.outsideActions.loading')} />}
        <SpecsProblemNotice problem={problem} onRetry={retry} />
        {lists && lists.lists.length === 0 && <ProjectEmpty icon={ListChecks} data-outside-no-lists=""><p className="text-label-sm text-muted-foreground">{t('specs.outsideActions.lists.empty')}</p></ProjectEmpty>}
        {lists && lists.lists.length > 0 && <ul aria-label={t('specs.outsideActions.lists.title')} className={`${SPECS_PANEL} divide-y divide-border`}>{lists.lists.map((list) => <ListRow key={list.id} list={list} org={org} projectKey={project.key} />)}</ul>}
        {lists?.more && <SecondaryButton className="self-center" disabled={isMore} onClick={more} data-outside-more="">{t(isMore ? 'specs.outsideActions.loading' : 'specs.outsideActions.lists.more')}</SecondaryButton>}
      </section>
      {isAccounts && <AccountsDialog client={client} orgId={org.orgId} onClose={() => setAccounts(false)} onChanged={() => {}} />}
    </ProjectFrame>
  )
}

export default function OutsideActionsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <OutsideActionsOf key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
