/**
 * **Work items and tickets in step** (JSY-2, docs/specs/jira.md): the page of one copied project on the tab **Tickets**, at `?sync=<its id>`, so that Back, a reload and a link lead where they say.
 *
 * - Everyone who sees the project reads it; Owners and Admins of the organisation (`knowledge.connect`) change it.
 * - On the left stands who decides about each field and what the words of the tracker mean, on the right the card that
 *   starts and stops it (`SyncSending.tsx`), which shows what the choice would do before it is saved. On a phone the card
 *   comes after who decides.
 * - One **Start** saves the choice and turns on both directions. Only following the tickets asks first, too, because the
 *   work items that link a ticket get its values at once. Turning it off gives every field back.
 * - What somebody chose and did not save stays while the browser tab is open, also when they look at another page.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { TRACKER_SYNC_LIMITS, WORK_ITEM_TICKET_FIELDS, type SpecProjectDetail, type Tracker, type TrackerSendingBody, type TrackerSync, type TrackerSyncBody } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useNow } from '../../shell/use-now'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { FIELD_KEYS } from '../items/model'
import { projectSettingsPath } from '../paths'
import { loadPeopleOfProject, ofWholeProject } from '../project-people'
import type { SpecsProblem } from '../specs-errors'
import { TRACKERS_REFRESH_MS, TRACKERS_WORKING_MS } from './model'
import { SyncForm, SyncOwners } from './SyncForm'
import './sync.css'
import { asksForSecret, bodyOf, differs, draftOf, labelsProblem, savedKey, syncProblem, type Member, type SyncDraft } from './sync-model'
import { StartSendingDialog, SyncSending } from './SyncSending'
import { SyncWebhook } from './SyncWebhook'
import { useTrackerWords } from './words'

/** What was chosen and not saved, by the tracker project's id. */
const drafts = new Map<string, SyncDraft>()
/** So long after a change the page is read more often: work items take over their tickets, and the tracker tries the webhook. */
const FOLLOW_MS = 2 * 60_000

type Doing = 'save' | 'on' | 'off' | 'webhook' | 'sending'

export function SyncPage({ orgId, orgSlug, project, trackerId, tracker, client, onNotAllowed }: { orgId: string; orgSlug: string; project: SpecProjectDetail; trackerId: string; tracker: Tracker | null; client: SpecsClient; onNotAllowed(): void }) {
  const [view, setView] = useState<TrackerSync | null>(null)
  const kind = (view?.tracker ?? tracker)?.kind
  const { t, i18n } = useTrackerWords(kind ?? '')
  const locale = i18n.language || 'en'
  const [loadProblem, setLoadProblem] = useState<SpecsProblem | null>(null)
  const [draft, setDraft] = useState<SyncDraft | null>(null)
  const [members, setMembers] = useState<readonly Member[]>([])
  const [busy, setBusy] = useState<Doing | null>(null)
  const [problem, setProblem] = useState<{ of: Doing; words: SpecsProblem } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [starting, setStarting] = useState(false)
  /** The question before the webhook, or the sign-in that may write, goes. */
  const [askingToEnd, setAskingToEnd] = useState<'webhook' | 'writer' | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [now, setNow] = useNow()
  const [followUntil, setFollowUntil] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const told = useRef<HTMLParagraphElement>(null)
  const running = useRef(false)
  /** Set when what was done takes the focus: once the question is gone, which holds the focus while it is there. */
  const tell = useRef(false)
  /** An answer that was asked for before a change is not shown. */
  const turn = useRef(0)

  const show = useCallback(
    (sync: TrackerSync, fresh = false) => {
      if (fresh) drafts.delete(trackerId)
      setView(sync)
      setDraft(drafts.get(trackerId) ?? draftOf(sync))
      setNow(serverNow())
    },
    [trackerId, setNow],
  )
  const read = useCallback(async () => {
    const mine = ++turn.current
    try {
      const { sync } = await client.call('specs.trackerSync.get', { params: { orgId, trackerId } })
      if (mine !== turn.current) return
      setLoadProblem(null)
      show(sync)
    } catch (error) {
      if (mine === turn.current) setLoadProblem(syncProblem(error))
    }
  }, [client, orgId, show, trackerId])
  useEffect(() => {
    void read()
    heading.current?.focus({ preventScroll: true })
    return () => {
      turn.current += 1
    }
  }, [read])
  usePeriodicRefresh(() => void read(), now < followUntil ? TRACKERS_WORKING_MS : TRACKERS_REFRESH_MS)

  useEffect(() => {
    if (!notice || asking || starting || !tell.current) return
    tell.current = false
    told.current?.focus()
  }, [asking, notice, starting])

  const manages = view?.canManage ?? false
  useEffect(() => {
    if (!manages) return
    let gone = false
    // without the names nobody can be chosen, and a reload asks again; a role on a part of the project does not reach every ticket
    void loadPeopleOfProject(client, orgId, { id: project.id, guest: project.guest }).then(({ assignees }) => {
      if (!gone) setMembers(ofWholeProject(assignees))
    })
    return () => {
      gone = true
    }
  }, [client, manages, orgId, project.guest, project.id])

  const changed = view !== null && draft !== null && differs(draft, view)
  function change(next: Partial<SyncDraft>) {
    if (!draft || !view) return
    const mine = { ...draft, ...next }
    setNotice(null)
    setDraft(mine)
    if (differs(mine, view)) drafts.set(trackerId, mine)
    else drafts.delete(trackerId)
  }

  /** One request at a time; what it refuses stands beside its button. */
  async function run(of: Doing, ask: () => Promise<string>) {
    if (running.current) return
    running.current = true
    turn.current += 1
    setBusy(of)
    setProblem(null)
    setNotice(null)
    try {
      const done = await ask()
      tell.current = of !== 'webhook'
      setNotice(done)
      setFollowUntil(serverNow() + FOLLOW_MS)
      setAsking(false)
    } catch (error) {
      const words = syncProblem(error, kind)
      setProblem({ of, words })
      if (words.notAllowed) onNotAllowed()
    } finally {
      running.current = false
      setBusy(null)
    }
  }
  const update = async (body: TrackerSyncBody) => {
    const { sync } = await client.call('specs.trackerSync.update', { params: { orgId, trackerId }, body })
    show(sync, true)
  }
  const save = () => run('save', async () => (await update(bodyOf(draft!, view!)), t(savedKey(view!))))
  const turnOn = () => run('on', async () => (await update({ ...bodyOf(draft!, view!), on: true }), t('specs.trackers.sync.turnedOn')))
  const turnOff = () => run('off', async () => (await update({ on: false }), t('specs.trackers.sync.turnedOff')))
  const make = (by: 'person' | 'nexgile') =>
    run('webhook', async () => {
      setSecret(null)
      const made = await client.call('specs.trackerSync.makeWebhook', { params: { orgId, trackerId }, body: { by } })
      show(made.sync)
      setSecret(made.secret)
      return t(by === 'nexgile' ? 'specs.trackers.sync.webhook.made' : asksForSecret(made.sync) ? 'specs.trackers.sync.webhook.readyAddress' : 'specs.trackers.sync.webhook.ready')
    })
  const bringSecret = (told: string) =>
    run('webhook', async () => {
      show((await client.call('specs.trackerSync.makeWebhook', { params: { orgId, trackerId }, body: { by: 'person', secret: told } })).sync)
      return t('specs.trackers.sync.webhook.secretSaved')
    })
  const unmake = () =>
    run('webhook', async () => {
      const { sync } = await client.call('specs.trackerSync.removeWebhook', { params: { orgId, trackerId } })
      setSecret(null)
      show(sync)
      return t('specs.trackers.sync.webhook.removed')
    })
  const sent = (sync: TrackerSync, words: string) => {
    show(sync)
    return t(words)
  }
  /** Throws what the server refuses: the question that asked says it. */
  const start = async (body: TrackerSendingBody) => {
    turn.current += 1
    // a new sign-in for what goes on already saves nothing else
    const saves = !view!.on || (!view!.sending.on && changed)
    const { sync } = await client.call('specs.trackerSending.start', { params: { orgId, trackerId }, body: { ...body, ...(saves ? { sync: { ...bodyOf(draft!, view!), on: true } } : {}) } })
    tell.current = true
    setProblem(null)
    show(sync, saves)
    setNotice(t('specs.trackers.sync.sending.started'))
    setFollowUntil(serverNow() + FOLLOW_MS)
  }
  const stop = (forget: boolean) => run('sending', async () => sent((await client.call('specs.trackerSending.stop', { params: { orgId, trackerId }, query: { writer: forget ? 'delete' : 'keep' } })).sync, forget ? 'specs.trackers.sync.sending.forgotten' : 'specs.trackers.sync.sending.stopped'))
  const retry = () => run('sending', async () => sent((await client.call('specs.trackerSending.retry', { params: { orgId, trackerId } })).sync, 'specs.trackers.sync.sending.retried'))

  const title = view?.tracker.name ?? tracker?.name ?? ''
  const connected = view !== null && view.tracker.state !== 'disconnected'
  const unsaveable = draft !== null && labelsProblem(draft.newTickets.labels) !== null
  // before it starts, Start is what is to be pressed
  const SaveButton = view?.on ? PrimaryButton : SecondaryButton
  const said = (of: Doing) => (problem?.of === of ? <SpecsProblemNotice problem={problem.words} /> : null)

  return (
    <div className="flex min-w-0 flex-col gap-5" data-tracker-sync={trackerId} data-sync-on={view ? (view.on ? 'yes' : 'no') : ''}>
      <header className="flex min-w-0 flex-col gap-1.5 border-b border-border pb-4">
        <ShellLink href={projectSettingsPath(orgSlug, project.key, 'tickets')} className="inline-flex min-h-6 w-fit items-center gap-1.5 text-label-sm underline underline-offset-2" data-sync-back="">
          <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
          {t('specs.trackers.mapping.back')}
        </ShellLink>
        <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none wrap-anywhere">{title ? t('specs.trackers.sync.title', { project: title }) : t('specs.trackers.sync.link')}</h2>
        <p className="text-label-sm text-muted-foreground">{t('specs.trackers.sync.intro')}</p>
      </header>

      {!view && !loadProblem && <SkeletonRows rows={5} label={t('specs.trackers.detail.loading')} />}
      {loadProblem && <SpecsProblemNotice problem={loadProblem} {...(loadProblem.gone ? {} : { onRetry: () => void read() })} />}

      {view && draft && (
        <>
          {!view.enabled && <Notice tone="info">{t('specs.trackers.sync.off')}</Notice>}
          {!connected && <Notice tone="info">{t('specs.trackers.errors.disconnected')}</Notice>}
          {!view.canManage && !project.switchedOff && <Notice tone="info">{t('specs.trackers.sync.readOnly')}</Notice>}

          <div className="sync-page">
            <SyncOwners view={view} draft={draft} busy={busy !== null} onChange={change} />

            <SyncSending orgId={orgId} orgSlug={orgSlug} projectKey={project.key} view={view} owners={draft.owners} client={client} busy={busy !== null} blocked={unsaveable} locale={locale} now={now} readAt={now} onAskStart={() => setStarting(true)} onAskFollow={() => setAsking(true)} onUnfollow={() => void turnOff()} onStop={(forget) => (forget ? setAskingToEnd('writer') : void stop(false))} onRetry={() => void retry()}>
              <p ref={told} tabIndex={-1} role="status" data-press-result="" className="text-label-sm font-medium outline-none wrap-anywhere empty:absolute" data-sync-notice="">{notice}</p>
              {said('off')}
              {said('sending')}
            </SyncSending>

            <div className="flex min-w-0 flex-col gap-5">
              <SyncForm view={view} draft={draft} members={members} busy={busy !== null} locale={locale} onChange={change} />

              {view.canManage && view.enabled && connected && (
                <form
                  className={`${PROJECT_SETTINGS_SECTION} sync-save`}
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (changed) void save()
                  }}
                  data-mapping-section="save"
                  {...(changed ? { 'data-sync-changed': '' } : {})}
                >
                  <SaveButton type="submit" className="min-h-9" disabled={busy !== null || !changed || unsaveable} data-sync-save="">{t(busy === 'save' ? 'specs.trackers.mapping.saving' : 'specs.trackers.mapping.save')}</SaveButton>
                  {changed && (
                    <SecondaryButton
                      className="min-h-9"
                      disabled={busy !== null}
                      onClick={() => {
                        drafts.delete(trackerId)
                        setDraft(draftOf(view))
                        setProblem(null)
                        setNotice(null)
                        told.current?.focus()
                      }}
                      data-sync-discard=""
                    >
                      {t('specs.trackers.mapping.discard')}
                    </SecondaryButton>
                  )}
                  {said('save')}
                </form>
              )}

              <SyncWebhook view={view} secret={secret} busy={busy !== null} locale={locale} now={now} onMake={(by) => void make(by)} onSecret={(told) => void bringSecret(told)} onRemove={() => setAskingToEnd('webhook')} />
              {said('webhook')}
            </div>
          </div>
        </>
      )}

      {askingToEnd && view && (
        <ConfirmDialog
          name={`sync-end-${askingToEnd}`}
          title={t(askingToEnd === 'webhook' ? 'specs.trackers.sync.webhook.removeTitle' : 'specs.trackers.sync.sending.forgetTitle')}
          description={t(askingToEnd === 'webhook' ? 'specs.trackers.sync.webhook.removeHelp' : 'specs.trackers.sync.sending.forgetHelp', { count: TRACKER_SYNC_LIMITS.everyMinutes })}
          confirmLabel={t(askingToEnd === 'webhook' ? 'specs.trackers.sync.webhook.remove' : 'specs.trackers.sync.sending.forget')}
          busyLabel={t('specs.trackers.sync.ending')}
          danger
          onConfirm={async () => {
            await (askingToEnd === 'webhook' ? unmake() : stop(true))
            setAskingToEnd(null)
          }}
          onClose={() => setAskingToEnd(null)}
        />
      )}

      {starting && view && draft && <StartSendingDialog view={view} owners={view.sending.on ? view.owners : draft.owners} locale={locale} onStart={start} onClose={() => setStarting(false)} />}

      {asking && view && draft && (
        <SettingsDialog
          name="turn-sync-on"
          title={t('specs.trackers.sync.turnOnTitle', { project: view.tracker.name })}
          description={
            <>
              <p>{t('specs.trackers.sync.turnOnHelp')}</p>
              <p data-sync-sets="">{t('specs.workItems.ticket.sets', { fields: formatList(WORK_ITEM_TICKET_FIELDS.filter((f) => draft.owners[f] === 'jira').map((f) => t(FIELD_KEYS[f] as string)), { locale }) })}</p>
            </>
          }
          busy={busy !== null}
          onClose={() => {
            setAsking(false)
            setProblem(null)
          }}
          onSubmit={() => void turnOn()}
          actions={
            <>
              <SecondaryButton onClick={() => setAsking(false)} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
              <PrimaryButton type="submit" disabled={busy !== null} data-sync-turn-confirm="">{t('specs.trackers.sync.turnOn')}</PrimaryButton>
            </>
          }
        >
          {said('on')}
        </SettingsDialog>
      )}
    </div>
  )
}
