/**
 * `/o/<slug>/settings/guests` (SGN-2.2, docs/specs/guests.md): the people from outside who can open documents of the
 * organisation, for its owners and admins (`guest.manage`): the current ones and the open invitations, or the past
 * ones, by mail domain; ending the access of several people, or of everybody from one domain, at once; and the rules
 * for guests: whether there are any, from which mail domains, and whether they may sign in with an email code while
 * the members must use the organisation's own sign-in. Inviting is done from a document or a project.
 *
 * What was selected is kept only while it is shown: a row that left the list is never ended by the button.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Globe, ShieldCheck, UserRoundX, Users } from 'lucide-react'
import { GUEST_LIMITS, type GuestEntry, type GuestSettings, type GuestsList } from '@nexgile/platform-client'
import { GUEST_ROLE_KEYS, lastDay } from '../../guest/model'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { shortName } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { GuestIdentity } from '../../specs/guests/GuestList'
import { grantTitle, GUEST_END_KEYS, guestName, isInvitation, PROJECT_GUESTS_FLAG } from '../../specs/guests/model'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { ListCount, ListEmpty } from '../components/SettingsList'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsSwitch } from '../components/SettingsSwitch'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { useLoaded } from '../components/use-loaded'
import { usePagedList } from '../components/use-paged-list'
import { formatDate } from '../format'
import { mergeSettings, settingsNow } from '../merge-settings'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { answersOf, parseDomains, REVIEW_CHOICES, settingsChanged } from './guests-model'

type Counts = Pick<GuestsList, 'used' | 'limit' | 'domains'>

export default function GuestsPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [notice, setNotice] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const rules = useLoaded<GuestSettings>(`guest-settings:${org.orgId}`, () => platform.call('guests.settings', { params: { orgId: org.orgId } }))
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.guests.title')}>{t('web.settings.guests.description')}</SettingsPageHeading>
      {notice && <Notice tone="info">{notice}</Notice>}
      <GuestsCard key={round} orgId={org.orgId} allowedDomains={rules.state.status === 'ready' ? rules.state.data.allowedDomains : undefined} onSaid={setNotice} />
      <RulesCard
        orgId={org.orgId}
        rules={rules}
        onSaved={() => {
          setNotice(null)
          // turning guests off ends their access: the list is read again
          setRound(value => value + 1)
        }}
      />
    </SettingsColumn>
  )
}

function GuestsCard({ orgId, allowedDomains, onSaid }: { orgId: string; allowedDomains: readonly string[] | undefined; onSaid(sentence: string): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [state, setState] = useState<'current' | 'ended'>('current')
  const [domain, setDomain] = useState('')
  const [counts, setCounts] = useState<Counts | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [asked, setAsked] = useState<{ ids: string[] } | { domain: string } | null>(null)
  const [guests, list] = usePagedList<GuestEntry>(`guests:${orgId}:${state}:${domain}`, async cursor => {
    const page = await platform.call('guests.list', { params: { orgId }, query: { limit: 50, state, ...(domain ? { domain } : {}), ...(cursor ? { cursor } : {}) } })
    setCounts({ used: page.used, limit: page.limit, domains: page.domains })
    return { items: page.items, nextCursor: page.nextCursor }
  })
  const current = state === 'current'
  // an invitation is withdrawn in its project; here a whole domain takes them too
  const endable = useMemo(() => guests.items.filter(entry => entry.state === 'active'), [guests.items])
  const chosen = current ? endable.filter(entry => selected.has(entry.id)) : []

  const columns: Column<GuestEntry>[] = [
    ...(current
      ? [{
          key: 'select',
          header: <span className="sr-only">{t('web.settings.guests.select')}</span>,
          className: 'w-8 align-top',
          cell: (entry: GuestEntry) =>
            isInvitation(entry) ? null : (
              <input
                type="checkbox"
                checked={selected.has(entry.id)}
                aria-label={t('web.settings.guests.selectOf', { name: guestName(entry) })}
                onChange={event => {
                  const next = new Set(selected)
                  if (event.target.checked) next.add(entry.id)
                  else next.delete(entry.id)
                  setSelected(next)
                }}
                data-guest-select={entry.id}
              />
            ),
        }]
      : []),
    { key: 'person', header: t('web.settings.guests.columnPerson'), className: 'align-top', cell: entry => <GuestIdentity entry={entry} allowedDomains={allowedDomains} /> },
    {
      key: 'access',
      header: t('web.settings.guests.columnAccess'),
      className: 'align-top max-md:col-span-full',
      cell: entry =>
        current ? (
          <ul className="flex flex-col gap-1 text-label-sm">
            {entry.grants.map(grant => (
              <li key={grant.id} className="min-w-0 break-words">
                {grantTitle(t, grant)}
                <span className="text-tertiary"> · {grant.projectName} · {t(GUEST_ROLE_KEYS[grant.role])} · {t('specs.guests.grant.until', { date: lastDay(grant.endsOn, locale) })}</span>
                {grant.pausedAt && <span className="text-destructive" data-guest-grant-paused={grant.id}> · {t('specs.guests.review.paused', { date: formatDate(grant.pausedAt, locale) ?? '' })}</span>}
                {grant.deleted && <span className="text-destructive" data-guest-grant-deleted={grant.id}> · {t('specs.guests.grant.deleted')}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-label-sm">{entry.end ? t(GUEST_END_KEYS[entry.end]) : ''}{entry.endedAt ? ` · ${formatDate(entry.endedAt, locale) ?? ''}` : ''}</span>
        ),
    },
  ]

  return (
    <>
      <SettingsCard
        id="settings-guests"
        icon={Users}
        title={<>{t('web.settings.guests.list')}{guests.status === 'ready' && <ListCount count={guests.items.length} more={guests.hasMore} />}</>}
        subtitle={counts && (counts.limit === null ? t('web.settings.guests.used', { count: counts.used }) : t('web.settings.guests.usedOf', { count: counts.used, limit: counts.limit }))}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label={t('web.settings.guests.show')} value={state} onChange={event => { setState(event.target.value === 'ended' ? 'ended' : 'current'); setSelected(new Set()) }} className="h-9 rounded-md border border-border bg-background px-3 text-label-sm max-sm:w-full" data-guests-state="">
              <option value="current">{t('web.settings.guests.current')}</option>
              <option value="ended">{t('web.settings.guests.past')}</option>
            </select>
            <select aria-label={t('web.settings.guests.domain')} value={domain} onChange={event => { setDomain(event.target.value); setSelected(new Set()) }} className="h-9 min-w-0 max-w-60 rounded-md border border-border bg-background px-3 text-label-sm max-sm:w-full max-sm:max-w-none" data-guests-domain="">
              <option value="">{t('web.settings.guests.allDomains')}</option>
              {/* the chosen one stays when nobody is left of it */}
              {domain && !counts?.domains.some(item => item.domain === domain) && <option value={domain}>{domain}</option>}
              {counts?.domains.map(item => <option key={item.domain} value={item.domain}>{t('web.settings.guests.domainCount', { domain: item.domain, count: item.guests })}</option>)}
            </select>
          </div>
        }
      >
        {current && (
          <div className="flex flex-wrap items-center gap-2" data-guests-actions="">
            <SecondaryButton disabled={chosen.length === 0} onClick={() => setAsked({ ids: chosen.slice(0, GUEST_LIMITS.endAtOnce).map(entry => entry.id) })} data-guests-end="">
              {chosen.length === 0 ? t('specs.guests.grant.end') : t('web.settings.guests.endSelected', { count: chosen.length })}
            </SecondaryButton>
            {domain && guests.items.length > 0 && (
              <SecondaryButton onClick={() => setAsked({ domain })} data-guests-end-domain="">{t('web.settings.guests.endDomain', { domain })}</SecondaryButton>
            )}
          </div>
        )}
        <SettingsTable
          name="guests"
          caption={t(current ? 'web.settings.guests.captionCurrent' : 'web.settings.guests.captionPast')}
          columns={columns}
          snapshot={guests}
          rowKey={(entry: GuestEntry) => entry.id}
          rowLabel={guestName}
          emptyText={<ListEmpty icon={UserRoundX} title={t(current ? 'web.settings.guests.empty' : 'web.settings.guests.emptyPast')}>{current ? t('web.settings.guests.emptyHint') : undefined}</ListEmpty>}
          onLoadMore={() => void list.loadMore()}
          onRetry={() => void (guests.status === 'error' ? list.load() : list.loadMore())}
        />
      </SettingsCard>
      {asked && (
        <ConfirmDialog
          name="end-guests"
          danger
          title={'domain' in asked ? t('web.settings.guests.endDomainTitle', { domain: asked.domain }) : t('web.settings.guests.endTitle', { count: asked.ids.length })}
          description={<p>{'domain' in asked ? t('web.settings.guests.endDomainText') : t('web.settings.guests.endText')}</p>}
          confirmLabel={t('specs.guests.grant.end')}
          busyLabel={t('specs.guests.ending')}
          onClose={() => setAsked(null)}
          onConfirm={async () => {
            const answer = await platform.call('guests.end', { params: { orgId }, body: 'domain' in asked ? { domain: asked.domain } : { guestIds: asked.ids } })
            onSaid([t('web.settings.guests.ended', { count: answer.ended }), ...(answer.invitations > 0 ? [t('web.settings.guests.withdrawn', { count: answer.invitations })] : [])].join(' '))
            setSelected(new Set())
            setAsked(null)
            void list.refresh()
          }}
        />
      )}
    </>
  )
}

function RulesCard({ orgId, rules: { state, reload, set }, onSaved }: { orgId: string; rules: ReturnType<typeof useLoaded<GuestSettings>>; onSaved(): void }) {
  // kept here: the form starts again with what was saved. Said beside its button, where the person looks
  const [said, setSaid] = useState<string | null>(null)
  // somebody else saved the rules meanwhile: theirs with this person's changes, to look at and save again
  const [merged, setMerged] = useState<GuestSettings | null>(null)
  if (state.status === 'loading') return <SettingsLoading />
  if (state.status === 'error') return <LoadFailed error={state.error} onRetry={reload} />
  return (
    <RulesForm
      key={JSON.stringify([state.data, merged])}
      orgId={orgId}
      saved={state.data}
      merged={merged}
      said={said}
      onEdited={() => setSaid(null)}
      onChangedMeanwhile={(theirs, draft) => {
        const now = { ...theirs, ssoEnforced: state.data.ssoEnforced }
        setMerged(mergeSettings({ ...draft, ssoEnforced: state.data.ssoEnforced }, state.data, now))
        set(now)
        setSaid(null)
      }}
      onSaved={(data, sentence) => {
        setMerged(null)
        set(data)
        setSaid(sentence)
        onSaved()
      }}
    />
  )
}

type GuestRules = Omit<GuestSettings, 'ssoEnforced'>

function RulesForm({ orgId, saved, merged, said, onEdited, onChangedMeanwhile, onSaved }: { orgId: string; saved: GuestSettings; merged: GuestSettings | null; said: string | null; onEdited(): void; onChangedMeanwhile(theirs: GuestRules, draft: GuestRules): void; onSaved(data: GuestSettings, sentence: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const start = merged ?? saved
  const [enabled, setEnabled] = useState(start.enabled)
  const [domains, setDomains] = useState(start.allowedDomains.join('\n'))
  const [allowWithSso, setAllowWithSso] = useState(start.allowWithSso)
  // SGN-10: roles on whole projects
  const projectsOn = useFlag(PROJECT_GUESTS_FLAG, orgId)
  const usesAi = useFlag('cloud.ai', orgId)
  const [reviewMonths, setReviewMonths] = useState(start.reviewMonths)
  const [agent, setAgent] = useState(start.agent)
  const [answers, setAnswers] = useState(String(start.agentAnswers))
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const parsed = parseDomains(domains)
  const agentAnswers = answersOf(answers)
  const answersFault = agentAnswers === null ? t('web.settings.guests.agentAnswersWrong', { max: GUEST_LIMITS.agentAnswersMax }) : null
  const next = { enabled, allowedDomains: parsed.domains, allowWithSso, reviewMonths, agent, agentAnswers: agentAnswers ?? saved.agentAnswers }
  const changed = settingsChanged(saved, next)
  const fault = parsed.wrong !== null ? t('web.settings.guests.domainWrong', { domain: shortName(parsed.wrong) }) : parsed.domains.length > GUEST_LIMITS.domains ? t('web.settings.guests.domainsTooMany', { max: GUEST_LIMITS.domains }) : null

  const save = async () => {
    const { ssoEnforced: _, ...expected } = saved
    let data: GuestSettings
    try {
      data = await platform.call('guests.updateSettings', { params: { orgId }, body: { ...next, expected } })
    } catch (error) {
      const now = settingsNow<GuestRules>(error)
      if (now) return onChangedMeanwhile(now, next)
      throw error
    }
    onSaved(data, t(saved.enabled && !enabled ? 'web.settings.guests.turnedOff' : 'web.settings.guests.saved'))
  }
  async function submit() {
    if (busy || !changed || fault || answersFault) return
    // everybody's access ends with this, at once
    if (saved.enabled && !enabled) return setAsked(true)
    setBusy(true)
    setProblem(null)
    try {
      await save()
    } catch (error) {
      setProblem(settingsProblem(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      noValidate
      onSubmit={event => {
        event.preventDefault()
        void submit()
      }}
      onChange={onEdited}
      className="flex flex-col gap-4"
      data-guest-rules={saved.enabled ? 'on' : 'off'}
    >
      <SettingsCard id="settings-guest-rules" icon={ShieldCheck} title={t('web.settings.guests.rules')} subtitle={t('web.settings.guests.rulesHint')}>
        <label className="flex items-start justify-between gap-4 text-label-sm">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="font-medium">{t('web.settings.guests.enabled')}</span>
            <span id={`${id}-enabled`} className="text-secondary">{t('web.settings.guests.enabledHint')}</span>
          </span>
          <SettingsSwitch checked={enabled} disabled={busy} aria-describedby={`${id}-enabled`} onChange={event => setEnabled(event.target.checked)} data-guests-enabled="" />
        </label>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-domains`} className="flex items-center gap-2 text-label-sm font-medium"><Globe aria-hidden="true" className="size-4 text-tertiary" />{t('web.settings.guests.allowedDomains')}</label>
          <textarea
            id={`${id}-domains`}
            rows={3}
            value={domains}
            disabled={busy}
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={fault ? true : undefined}
            aria-describedby={`${id}-domains-hint`}
            onChange={event => setDomains(event.target.value)}
            className={`w-full min-w-0 rounded-md border bg-background px-3 py-2 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${fault ? 'border-destructive' : 'border-border'}`}
            data-guests-domains=""
          />
          <p id={`${id}-domains-hint`} className={`text-label-sm [overflow-wrap:anywhere] ${fault ? 'text-destructive' : 'text-secondary'}`}>{fault ?? t('web.settings.guests.allowedDomainsHint')}</p>
        </div>
        <label className="flex items-start justify-between gap-4 text-label-sm">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="font-medium">{t('web.settings.guests.allowWithSso')}</span>
            <span id={`${id}-sso`} className="text-secondary">{t(saved.ssoEnforced ? 'web.settings.guests.allowWithSsoNow' : 'web.settings.guests.allowWithSsoLater')}</span>
          </span>
          <SettingsSwitch checked={allowWithSso} disabled={busy} aria-describedby={`${id}-sso`} onChange={event => setAllowWithSso(event.target.checked)} data-guests-sso="" />
        </label>
        {projectsOn && (
          <>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-review`} className="text-label-sm font-medium">{t('web.settings.guests.review')}</label>
              <select id={`${id}-review`} value={reviewMonths} disabled={busy} aria-describedby={`${id}-review-hint`} onChange={event => setReviewMonths(Number(event.target.value))} className="h-9 w-full min-w-0 rounded-md border border-border bg-background px-3 text-label-sm sm:max-w-60" data-guests-review="">
                {REVIEW_CHOICES.map(months => <option key={months} value={months}>{months === 0 ? t('web.settings.guests.reviewNever') : t('web.settings.guests.reviewMonths', { count: months })}</option>)}
                {!(REVIEW_CHOICES as readonly number[]).includes(reviewMonths) && <option value={reviewMonths}>{t('web.settings.guests.reviewMonths', { count: reviewMonths })}</option>}
              </select>
              <p id={`${id}-review-hint`} className="text-label-sm text-secondary">{t('web.settings.guests.reviewHint', { count: GUEST_LIMITS.reviewDays })}</p>
            </div>
            {usesAi && <label className="flex items-start justify-between gap-4 text-label-sm">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium">{t('web.settings.guests.agent')}</span>
                <span id={`${id}-agent`} className="text-secondary">{t('web.settings.guests.agentHint')}</span>
              </span>
              <SettingsSwitch checked={agent} disabled={busy} aria-describedby={`${id}-agent`} onChange={event => setAgent(event.target.checked)} data-guests-agent="" />
            </label>}
            {usesAi && agent && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${id}-answers`} className="text-label-sm font-medium">{t('web.settings.guests.agentAnswers')}</label>
                <input
                  id={`${id}-answers`}
                  inputMode="numeric"
                  value={answers}
                  disabled={busy}
                  aria-invalid={answersFault ? true : undefined}
                  aria-describedby={`${id}-answers-hint`}
                  onChange={event => setAnswers(event.target.value)}
                  className={`h-9 w-full min-w-0 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent sm:max-w-40 ${answersFault ? 'border-destructive' : 'border-border'}`}
                  data-guests-agent-answers=""
                />
                <p id={`${id}-answers-hint`} className={`text-label-sm ${answersFault ? 'text-destructive' : 'text-secondary'}`}>{answersFault ?? t('web.settings.guests.agentAnswersHint')}</p>
              </div>
            )}
          </>
        )}
        {merged && <Notice tone="info">{t('web.settings.changedMeanwhile')}</Notice>}
        <ProblemNotice problem={problem} />
        <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
          <p role="status" className="min-w-0 text-label-sm text-secondary empty:hidden" data-guest-rules-said="">{said}</p>
          <PrimaryButton type="submit" disabled={busy || !changed || fault !== null || answersFault !== null} aria-disabled={busy || !changed || fault !== null || answersFault !== null} data-guest-rules-save="">{busy ? t('web.settings.guests.saving') : t('web.settings.guests.save')}</PrimaryButton>
        </div>
      </SettingsCard>
      {asked && (
        <ConfirmDialog
          name="guests-off"
          danger
          title={t('web.settings.guests.offTitle')}
          description={<p>{t('web.settings.guests.offText')}</p>}
          confirmLabel={t('web.settings.guests.offConfirm')}
          busyLabel={t('web.settings.guests.saving')}
          onClose={() => setAsked(false)}
          onConfirm={async () => {
            await save()
            setAsked(false)
          }}
        />
      )}
    </form>
  )
}
