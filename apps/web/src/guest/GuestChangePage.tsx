/**
 * A change request that a guest is to decide, `/shared/:orgSlug/changes/:requestId` (SCP-3 with SGN-2): what is asked,
 * what it costs, what it touches, and **Decide** while it waits and its project can be changed (RPL-9). The touched documents they were given are named and
 * open on their own page; of the others they read only how many there are, because a guest never learns of a document
 * that was not given to them.
 *
 * Somebody without a name is asked for it first, as before an approval: a decision shows who gave it. The page is read
 * again every minute and on window focus; once their access ends it says so, in place.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GuestChangeRequest } from '@nexgile/platform-client'
import { Notice, PrimaryButton } from '../pages/page-parts'
import { shortName } from '../shell/display'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { useSession } from '../shell/session'
import { useShellTitle } from '../shell/titles'
import { DecideDialog } from '../specs/change-requests/dialogs'
import { changeProblem, DECISION_KEYS, shownState } from '../specs/change-requests/model'
import { ChangedWords, ChangeStateBadge, CostFacts, EffectView, Words, type ChangesClient } from '../specs/change-requests/parts'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../specs/components/parts'
import { Fact } from '../specs/releases/parts'
import { useVersionTimes } from '../specs/versions/parts'
import { GuestName } from './GuestName'
import type { GuestOrg } from './orgs'
import { guestDocumentPath, guestHomePath } from './paths'
import { GUEST_RECHECK_MS } from './recheck'

type Loaded = { status: 'loading' } | { status: 'ready'; request: GuestChangeRequest } | { status: 'gone' } | { status: 'error'; error: unknown }

export function GuestChangePage({ org, requestId, client = platform }: { org: GuestOrg; requestId: string; client?: ChangesClient }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const heading = usePageHeadingFocus()
  const [state, setState] = useState<Loaded>({ status: 'loading' })
  const [deciding, setDeciding] = useState(false)
  const [said, setSaid] = useState('')
  const round = useRef(0)
  const status = useRef<Loaded['status']>('loading')
  status.current = state.status

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const request = await client.call('guest.changeRequests.get', { params: { orgId: org.orgId, requestId } })
        if (mine === round.current) setState({ status: 'ready', request })
      } catch (error) {
        if (mine !== round.current) return
        if (changeProblem(error).gone) {
          setState({ status: 'gone' })
          // sent again, it is another request: the question does not come back by itself
          setDeciding(false)
        }
        // a quiet read that failed otherwise keeps what is shown
        else if (!quiet) setState({ status: 'error', error })
      }
    },
    [client, org.orgId, requestId],
  )
  useEffect(() => {
    void load(false)
    const again = () => {
      if (status.current === 'ready' || status.current === 'gone') void load(true)
    }
    const timer = setInterval(again, GUEST_RECHECK_MS)
    window.addEventListener('focus', again)
    return () => {
      round.current += 1
      clearInterval(timer)
      window.removeEventListener('focus', again)
    }
  }, [load])

  const request = state.status === 'ready' ? state.request : null
  useShellTitle(request ? 'web.guest.change.pageTitle' : null, request ? { title: shortName(request.title, 80) } : undefined)

  async function decide(body: Pick<GuestChangeRequest, 'version'> & { decision: NonNullable<GuestChangeRequest['decision']>; reason: string }) {
    try {
      const decided = await client.call('guest.changeRequests.decide', { params: { orgId: org.orgId, requestId }, body })
      round.current += 1
      setState({ status: 'ready', request: decided })
      setSaid(t('specs.changes.said.decided'))
      setDeciding(false)
      heading.current?.focus()
    } catch (error) {
      const { stale, gone } = changeProblem(error)
      if (stale || gone) void load(true)
      throw error
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 font-sans text-foreground sm:py-8" data-guest-change={requestId}>
      <nav aria-label={t('web.guest.home.title')} className="text-label-sm">
        <ShellLink href={guestHomePath(org.slug)} className="underline-offset-2 hover:underline" data-guest-home-link="">
          {t('web.guest.home.link', { org: org.name })}
        </ShellLink>
      </nav>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold wrap-anywhere outline-none" dir="auto">
        {request ? request.title : state.status === 'loading' ? t('specs.changes.loading') : t('web.guest.change.title')}
      </h1>
      <p role="status" className="sr-only" data-change-said="">{said}</p>
      {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.changes.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={changeProblem(state.error)} onRetry={() => void load(false)} />}
      {state.status === 'gone' && (
        <div data-guest-gone="">
          <Notice tone="info">{t('web.guest.change.gone')}</Notice>
        </div>
      )}
      {request && <GuestChangeView request={request} orgSlug={org.slug} onDecide={() => setDeciding(true)} />}
      {request && deciding && session && (
        session.user.displayName?.trim() ? (
          <DecideDialog
            request={{ ...request, release: request.releaseName, named: request.documents.map((d) => d.document) }}
            onClose={() => setDeciding(false)}
            onDecide={(decision, reason, version) => decide({ decision, reason, version })}
          />
        ) : (
          <GuestName onClose={() => setDeciding(false)} />
        )
      )}
    </div>
  )
}

export function GuestChangeView({ request: r, orgSlug, onDecide }: { request: GuestChangeRequest; orgSlug: string; onDecide(): void }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  return (
    <div className="flex min-w-0 flex-col gap-5" data-change-request={r.key} data-change-request-state={shownState(r)}>
      <div className="flex min-w-0 flex-col gap-3">
        <p className="flex flex-wrap items-center gap-2 text-label-sm">
          <span className="font-mono">{r.key}</span>
          <ChangeStateBadge state={shownState(r)} />
          <span className="min-w-0 text-foreground/70 wrap-anywhere" dir="auto">{r.projectName}</span>
        </p>
        {r.state === 'in_review' && r.readOnly && <p className="text-label-sm" data-change-rests="">{t('specs.changes.rests')}</p>}
        {r.state === 'in_review' && !r.readOnly && (
          <>
            <p className="text-label-sm font-medium" data-change-my-turn="">{t('specs.changes.myTurn')}</p>
            <PrimaryButton className="w-fit" onClick={onDecide} data-change-action="decide">{t('specs.changes.decide.open')}</PrimaryButton>
          </>
        )}
        {r.verdict && (
          <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border p-4 text-label-sm" data-change-verdict={r.verdict.decision}>
            <p className="font-medium">{t(DECISION_KEYS[r.verdict.decision].yours, { time: dateTime(r.verdict.at) })}</p>
            <p className="min-w-0 whitespace-pre-wrap wrap-anywhere" dir="auto" data-change-reason="">{r.verdict.reason}</p>
          </div>
        )}
      </div>
      <section aria-labelledby="guest-change-asked" className="flex min-w-0 flex-col gap-3">
        <h2 id="guest-change-asked" className="text-label-lg font-semibold">{t('specs.changes.asked')}</h2>
        <CostFacts request={r}>
          {r.releaseName !== null && <Fact label={t('specs.changes.form.release')}><span dir="auto">{r.releaseName}</span></Fact>}
          <Fact label={t('specs.changes.sent')}>{dateTime(r.sentAt)}</Fact>
        </CostFacts>
        <Words title={t('specs.changes.form.why')} name="why">{r.why}</Words>
        <Words title={t('specs.changes.form.what')} name="what">{r.what}</Words>
        <Words title={t('specs.changes.form.risk')} name="risk">{r.risk}</Words>
        <ChangedWords places={r.places} suggestions={r.suggestions} documents={new Map(r.documents.map((d) => [d.document.id, d.document]))} hidden={r.hiddenChanges} />
      </section>
      <section aria-labelledby="guest-change-effect" className="flex min-w-0 flex-col gap-3" data-change-effect-box="">
        <h2 id="guest-change-effect" className="text-label-lg font-semibold">{t(r.state === 'in_review' ? 'specs.changes.effect.title' : 'specs.changes.effect.then')}</h2>
        <EffectView effect={r} at={null} hidden={r.hiddenDocuments} hrefOf={(id) => guestDocumentPath(orgSlug, id)} />
      </section>
    </div>
  )
}
