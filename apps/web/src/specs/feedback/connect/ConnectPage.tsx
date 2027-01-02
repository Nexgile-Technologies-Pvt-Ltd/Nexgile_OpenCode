/**
 * **Connect** (BTN-3): `/o/:orgSlug/specs/:projectKey/feedback/connect`, where people begin when their users shall tell them something at the
 * place where it happened. At the left stand the ways in, the easiest first; at the right a live example of the button follows the settings.
 *
 * - An empty project has no key. The first press that needs one (Copy, See it live, a test, Cowork) makes it, and nothing before that.
 * - Which sender is shown and what is open stand in the address (`?sender=…&open=settings`), so a reload and a second tab show the same.
 * - What an application sends is no change that a page is told of, so an open page asks every few seconds.
 * - Who may not change it sees the ways and what was heard, without a key.
 * - Where the application runs is asked above both ways: a button at an address that is not allowed sends nothing, whoever put it there. So Cowork
 *   asks for it before the run, and an address that was refused is shown, one press away from being allowed.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleHelp, Plus } from 'lucide-react'
import { FEEDBACK_SENDER_LIMITS, type FeedbackSender, type SpecProjectDetail, type WorkItemDetail } from '@nexgile/platform-client'
import { unlessGone } from '../../specs-errors'
import { guidePath } from '../../../guides/guides'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { ToldValue, ToldValues } from '../../../settings/components/ToldValues'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { useFlag } from '../../../shell/flags'
import { useAddHelpEntry } from '../../../shell/help-entry'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch, useWayFromHere } from '../../../shell/router'
import { useNow } from '../../../shell/use-now'
import { PageBar } from '../../components/PageBar'
import { SkeletonRows } from '../../components/parts'
import { ProjectFrame } from '../../components/ProjectFrame'
import { SPECS_LABEL, SPECS_SELECT } from '../../components/specs-styles'
import { useSearchAndAgent } from '../../components/useSearchAndAgent'
import { useProjectEvents, type SpecsClient } from '../../hooks/useSpecsProject'
import { runWords } from '../../items/model'
import { RunInCloudDialog } from '../../items/RunInCloudDialog'
import { WithProject } from '../../pages/WithProject'
import { feedbackConnectPath, projectSettingsPath, workItemPath } from '../../paths'
import { projectAllows } from '../../permissions'
import { mayTriage, type FeedbackProblem } from '../model'
import { FeedbackProblemNotice } from '../parts'
import { copyWhenThere, selectAll } from './copy'
import { CoworkCard, type CoworkCardProps } from './CoworkCard'
import { LiveExample } from './LiveExample'
import { HEARD_REFRESH_MS, linesFor, PLAIN_LOOK, placeOfSearch, promptFor, searchOfPlace, senderProblem, testProblem, withAddress, type ConnectPlace, type Words } from './model'
import { OtherWays } from './OtherWays'
import { tellUnsaved } from '../../components/unsaved-elsewhere'
import { SendersStore } from './saver'
import { SenderSettings, type Asked } from './SenderSettings'
import { TwoLines, type TwoLinesProps } from './TwoLines'
import { WhereItRuns } from './WhereItRuns'

const REPOSITORIES_REFRESH_MS = 60_000
const openGuide = () => void window.open(guidePath('feedback-button'), '_blank', 'noopener,noreferrer')

function Connect({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const leadOn = useWayFromHere()
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const [search, agent] = useSearchAndAgent(org, project)
  const mayChange = mayTriage(project) && !project.switchedOff
  const isOn = useFlag('specs.feedback_button', org.orgId)
  const usesAi = useFlag('cloud.ai', org.orgId)
  const [store] = useState((): SendersStore => {
    const path = feedbackConnectPath(org.slug, project.key)
    const own = new SendersStore(client, { orgId: org.orgId, projectId: project.id }, ({ name }, problem) => tellUnsaved({ orgId: org.orgId, name, problem, path, again: problem.retryable ? () => void own.save() : null }))
    return own
  })
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const [now, setNow] = useNow()

  const address = useShellSearch()
  const place = useMemo(() => placeOfSearch(address), [address])
  const go = useCallback((next: Partial<ConnectPlace>) => leadOn(feedbackConnectPath(org.slug, project.key, searchOfPlace({ ...placeOfSearch(window.location.search), ...next })), { replace: true }), [org.slug, project.key, leadOn])

  const refresh = useCallback(() => void store.refresh().then(() => setNow(serverNow())), [store, setNow])
  useEffect(refresh, [refresh])
  usePeriodicRefresh(refresh, HEARD_REFRESH_MS)
  useProjectEvents(org.orgId, project.id, refresh)
  useAddHelpEntry('feedbackButton', 'specs.feedback.connect.help', openGuide, 'guide')

  const [hasRepository, setHasRepository] = useState<boolean | null>()
  const askRepositories = useCallback(() => {
    if (!mayChange) return
    client.call('specs.repositories.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 1 } }).then(({ items }) => setHasRepository(items.length > 0), () => setHasRepository((known) => known ?? null))
  }, [client, org.orgId, project.id, mayChange])
  useEffect(askRepositories, [askRepositories])
  usePeriodicRefresh(askRepositories, REPOSITORIES_REFRESH_MS)

  const { senders } = state
  const sender = senders?.find(({ id }) => id === place.sender) ?? senders?.[0] ?? null
  const origin = window.location.origin
  const lines = linesFor(origin, sender?.key ?? null, sender?.look ?? PLAIN_LOOK)

  // ── the presses ──
  const [busy, setBusy] = useState<TwoLinesProps['busy'] | 'address'>(null)
  const [cowork, setCowork] = useState<CoworkCardProps['busy']>(null)
  const [copied, setCopied] = useState<TwoLinesProps['copied']>(null)
  const [prompt, setPrompt] = useState<CoworkCardProps['prompt']>(null)
  const [tested, setTested] = useState(false)
  const [asked, setAsked] = useState(0)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const [coworkProblem, setCoworkProblem] = useState<CoworkCardProps['problem']>(null)
  const [typed, setTyped] = useState<{ typed: string; problem: Words | null }>({ typed: '', problem: null })
  /** Cowork waits for the address. */
  const [isAskedWhere, setIsAskedWhere] = useState(false)
  const [allowed, setAllowed] = useState<string | null>(null)
  const [run, setRun] = useState<WorkItemDetail | null>(null)
  const [started, setStarted] = useState<string | null>(null)
  const [dialog, setDialog] = useState<Asked | 'another' | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const code = useRef<HTMLPreElement>(null)
  const promptCode = useRef<HTMLPreElement>(null)
  const addressField = useRef<HTMLInputElement>(null)
  /** One press at a time, also before React has drawn the button that is locked. */
  const pressed = useRef(false)

  // a copy that was said to be there is an old one after a change of the lines
  const line = lines.join('\n')
  useEffect(() => setCopied(null), [line, sender?.addresses.length])
  useEffect(() => {
    setPrompt(null)
    setTested(false)
    setProblem(null)
    setCoworkProblem(null)
    setIsAskedWhere(false)
    setAllowed(null)
  }, [sender?.id])

  /** The sender that is shown, with the address that stands in the field; an empty project gets its first one now. Null: the address is none. */
  function withSender(where = typed.typed): Promise<FeedbackSender> | null {
    let addresses: string[] = []
    if (where.trim()) {
      const read = withAddress(sender?.addresses ?? [], where)
      if ('problem' in read) {
        setTyped({ typed: where, problem: read.problem })
        addressField.current?.focus()
        return null
      }
      addresses = read.addresses
      if (sender) {
        setTyped({ typed: '', problem: null })
        store.change(sender.id, { addresses })
        return Promise.resolve({ ...sender, addresses })
      }
    }
    if (sender) return Promise.resolve(sender)
    return store.ensure([...project.name].slice(0, FEEDBACK_SENDER_LIMITS.nameChars).join('').trim(), addresses).then((made) => {
      setTyped({ typed: '', problem: null })
      return made
    })
  }

  async function press(what: NonNullable<typeof busy>, work: (there: Promise<FeedbackSender>) => Promise<void>, sentenceOf: (error: unknown) => FeedbackProblem = senderProblem) {
    if (pressed.current) return
    setProblem(null)
    setTested(false)
    const there = withSender()
    if (!there) return
    pressed.current = true
    setBusy(what)
    try {
      await work(there)
    } catch (error) {
      setProblem(sentenceOf(error))
    } finally {
      pressed.current = false
      setBusy(null)
    }
  }

  const copyLines = () =>
    press('lines', async (there) => {
      const copying = copyWhenThere(there.then((one) => linesFor(origin, one.key, one.look).join('\n')))
      copying.catch(() => {})
      await there
      const isCopied = await copying.then(() => true, () => false)
      // after the lines of a new key were drawn
      setTimeout(() => {
        setCopied(isCopied ? 'yes' : 'byHand')
        if (!isCopied) selectAll(code.current)
      }, 0)
    })

  const seeLive = () =>
    press('live', async (there) => {
      await there
      setAsked((times) => times + 1)
    })

  const sendTest = () =>
    press(
      'test',
      async (there) => {
        const one = await there
        await client.call('specs.feedback.send', { params: { key: one.key! }, body: { text: t('specs.feedback.connect.test.words'), page: window.location.pathname, language: i18n.language, test: true } })
        await store.refresh()
        setNow(serverNow())
        setTested(true)
      },
      testProblem,
    )

  function addAddress() {
    // Cowork asked for it, and goes on with it
    if (isAskedWhere && typed.typed.trim()) return void addWithCowork()
    const read = withAddress(sender?.addresses ?? [], typed.typed)
    if ('problem' in read) return setTyped({ ...typed, problem: read.problem })
    if (!sender) return void press('address', async (there) => void (await there))
    setTyped({ typed: '', problem: null })
    store.change(sender.id, { addresses: read.addresses })
  }

  async function copyPrompt() {
    if (cowork) return
    setCoworkProblem(null)
    const there = withSender()
    if (!there) return
    setCowork('prompt')
    try {
      const words = there.then((one) => promptFor(origin, project.name, one))
      const copying = copyWhenThere(words)
      copying.catch(() => {})
      const text = await words
      const isCopied = await copying.then(() => true, () => false)
      setPrompt(isCopied ? 'copied' : { text })
      if (!isCopied) setTimeout(() => selectAll(promptCode.current), 0)
    } catch (error) {
      setCoworkProblem({ ...senderProblem(error), of: 'prompt' })
    } finally {
      setCowork(null)
    }
  }

  /** Without an address the agent would build a button that sends nothing: that is asked first, and who does not know it yet goes on. */
  async function addWithCowork(isWithoutAddress = false) {
    if (cowork) return
    setCoworkProblem(null)
    setStarted(null)
    if (!isWithoutAddress && !sender?.addresses.length && !typed.typed.trim()) {
      setIsAskedWhere(true)
      setTyped({ typed: '', problem: null })
      addressField.current?.focus()
      return
    }
    if (isWithoutAddress) setTyped({ typed: '', problem: null })
    const there = withSender(isWithoutAddress ? '' : typed.typed)
    // it is still asked while what was typed is no address
    if (!there) return
    setIsAskedWhere(false)
    setCowork('item')
    try {
      const one = await there
      // the item gets the lines as they stand here
      await store.save()
      const { sender: now, workItem } = await client.call('specs.feedbackSenders.workItem', { params: { orgId: org.orgId, senderId: one.id } })
      store.put(now)
      setRun(await client.call('specs.workItems.get', { params: { orgId: org.orgId, key: workItem.key } }))
    } catch (error) {
      setCoworkProblem({ ...senderProblem(error), of: 'item' })
    } finally {
      setCowork(null)
    }
  }

  const unsaved = sender && state.problem?.senderId === sender.id && (
    <div className="flex min-w-0 flex-col items-start gap-2" data-connect-unsaved="">
      <FeedbackProblemNotice problem={state.problem} />
      <span className="flex flex-wrap gap-2">
        {/* the sentence about a colleague's words says what saving again does */}
        <SecondaryButton onClick={() => void store.save()}>{t(state.problem?.key.startsWith('specs.meanwhile.') ? 'specs.feedback.connect.settings.saveAgain' : 'specs.project.retry')}</SecondaryButton>
        <SecondaryButton onClick={() => store.forget(sender.id)}>{t('specs.feedback.connect.settings.takeBack')}</SecondaryButton>
      </span>
    </div>
  )
  const bar = (
    <PageBar
      title={t('specs.feedback.connect.title')}
      headingRef={heading}
      actions={[search, agent]}
      menu={[
        {
          id: 'connect',
          entries: [
            mayChange && (senders?.length ?? 0) > 0 && { id: 'another', label: t('specs.feedback.connect.another.open'), icon: Plus, onSelect: () => setDialog('another'), data: { 'data-connect-another': '' } },
            { id: 'guide', label: t('specs.feedback.connect.help'), icon: CircleHelp, onSelect: openGuide, data: { 'data-connect-guide': '' } },
          ],
        },
      ]}
    />
  )

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="feedback" title={t('specs.feedback.connect.title')} bar={bar}>
      <div className="@container flex min-w-0 flex-col gap-4" data-connect={mayChange ? 'change' : 'read'}>
        <p className="text-label text-foreground/70">{t('specs.feedback.connect.subtitle')}</p>
        {!isOn && <Notice tone="info">{t('specs.feedback.connect.flagOff')}</Notice>}
        {senders === null ? (
          state.loadProblem ? <FeedbackProblemNotice problem={state.loadProblem} onRetry={refresh} /> : <SkeletonRows rows={6} />
        ) : (
          <div className="grid min-w-0 items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
            <div className="flex min-w-0 flex-col gap-4">
              {senders.length > 1 && (
                <label className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className={SPECS_LABEL}>{t('specs.feedback.connect.application')}</span>
                  <select className={`${SPECS_SELECT} min-h-9 min-w-0 max-w-full flex-1 basis-40 pointer-coarse:min-h-11`} value={sender?.id} onChange={(event) => go({ sender: event.target.value })} data-connect-sender="">
                    {senders.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
                  </select>
                </label>
              )}
              {mayChange && (
                <WhereItRuns
                  sender={sender}
                  now={now}
                  address={typed}
                  fieldRef={addressField}
                  busy={busy === 'address'}
                  onLater={isAskedWhere && usesAi ? () => void addWithCowork(true) : null}
                  allowed={allowed}
                  unsaved={place.open === 'settings' ? null : unsaved}
                  onAddress={(value) => setTyped({ typed: value, problem: null })}
                  onAddAddress={addAddress}
                  onAllow={(address) => {
                    if (!sender) return
                    store.change(sender.id, { addresses: [...sender.addresses, address] })
                    setAllowed(address)
                  }}
                />
              )}
              {usesAi && <CoworkCard
                workItem={sender?.workItem ?? null}
                itemHref={(key) => workItemPath(org.slug, project.key, key)}
                hasRepository={hasRepository}
                repositoriesHref={projectAllows(project, 'repositories.manage') ? projectSettingsPath(org.slug, project.key, 'repositories') : null}
                mayChange={mayChange}
                busy={cowork}
                started={started}
                prompt={prompt}
                promptRef={promptCode}
                problem={coworkProblem}
                onAdd={() => void addWithCowork()}
                onPrompt={() => void copyPrompt()}
              />}
              <TwoLines
                sender={sender}
                lines={lines}
                codeRef={code}
                tests={state.tests}
                now={now}
                isOld={state.isOld}
                mayChange={mayChange}
                busy={busy === 'address' ? null : busy}
                copied={copied}
                tested={tested}
                problem={problem}
                areSettingsOpen={place.open === 'settings'}
                settings={
                  sender && (
                    <div className="flex min-w-0 flex-col gap-3">
                      {unsaved}
                      <SenderSettings key={sender.id} sender={sender} takenName={state.takenName?.senderId === sender.id ? state.takenName.name : null} saving={state.saving} onChange={(change, save, from) => store.change(sender.id, change, save, from)} onAsk={setDialog} />
                    </div>
                  )
                }
                onCopy={() => void copyLines()}
                onLive={() => void seeLive()}
                onTest={() => void sendTest()}
                onSettings={() => go({ open: place.open === 'settings' ? null : 'settings' })}
                onSwitchOn={() => sender && store.change(sender.id, { enabled: true })}
              />
              <OtherWays org={org} project={project} client={client} mayChange={mayChange} open={place.open} onOpen={(part) => go({ open: part })} onNotAllowed={onNotAllowed} />
            </div>
            <div className="min-w-0 @4xl:sticky @4xl:top-4">
              <LiveExample look={sender?.look ?? PLAIN_LOOK} formKey={sender?.key ?? null} asked={asked} onAsk={mayChange ? () => void seeLive() : null} />
            </div>
          </div>
        )}
      </div>
      {run && (
        <RunInCloudDialog
          client={client}
          orgId={org.orgId}
          orgSlug={org.slug}
          projectId={project.id}
          projectKey={project.key}
          itemKey={run.key}
          about={runWords(run)}
          assumptions={run.assumptions}
          oddities={run.oddities}
          onClose={() => setRun(null)}
          onStarted={() => {
            setStarted(run.key)
            setRun(null)
            refresh()
          }}
          onView={() => navigateShell(workItemPath(org.slug, project.key, run.key))}
        />
      )}
      {dialog === 'another' && (
        <AnotherDialog
          store={store}
          onClose={() => setDialog(null)}
          onMade={(made) => {
            setDialog(null)
            go({ sender: made.id })
          }}
        />
      )}
      {sender && dialog === 'key' && (
        <ConfirmDialog
          name="connect-key"
          title={t('specs.feedback.connect.key.title')}
          description={<p>{t('specs.feedback.connect.key.text')}</p>}
          confirmLabel={t('specs.feedback.connect.key.change')}
          busyLabel={t('specs.feedback.connect.key.changing')}
          describe={senderProblem}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const { sender: now } = await client.call('specs.feedbackSenders.changeKey', { params: { orgId: org.orgId, senderId: sender.id }, body: { key: sender.key! } })
            store.put(now)
            setDialog(null)
          }}
        />
      )}
      {sender && dialog === 'secret' && (
        <ConfirmDialog
          name="connect-secret"
          title={t(sender.secretMadeAt ? 'specs.feedback.connect.secret.againTitle' : 'specs.feedback.connect.secret.make')}
          description={<p>{t(sender.secretMadeAt ? 'specs.feedback.connect.secret.againText' : 'specs.feedback.connect.secret.makeText')}</p>}
          confirmLabel={t(sender.secretMadeAt ? 'specs.feedback.connect.secret.again' : 'specs.feedback.connect.secret.make')}
          busyLabel={t('specs.feedback.connect.alarms.making')}
          describe={senderProblem}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const made = await client.call('specs.feedbackSenders.makeSecret', { params: { orgId: org.orgId, senderId: sender.id }, body: { secretMadeAt: sender.secretMadeAt } })
            store.put(made.sender)
            setSecret(made.secret)
            setDialog(null)
          }}
        />
      )}
      {secret && (
        <SettingsDialog
          name="connect-secret-shown"
          wide
          title={t('specs.feedback.connect.secret.shown')}
          description={<p>{t('specs.feedback.connect.secret.once')}</p>}
          onClose={() => setSecret(null)}
          actions={<PrimaryButton onClick={() => setSecret(null)}>{t('specs.feedback.connect.secret.kept')}</PrimaryButton>}
        >
          <ToldValues><ToldValue name="secret" label={t('specs.feedback.connect.secret.value')} value={secret} copy /></ToldValues>
        </SettingsDialog>
      )}
      {sender && dialog === 'removeSecret' && (
        <ConfirmDialog
          name="connect-secret-remove"
          danger
          title={t('specs.feedback.connect.secret.removeTitle')}
          description={<p>{t('specs.feedback.connect.secret.removeText')}</p>}
          confirmLabel={t('specs.feedback.connect.secret.remove')}
          busyLabel={t('specs.feedback.connect.removing')}
          describe={senderProblem}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const { sender: now } = await client.call('specs.feedbackSenders.removeSecret', { params: { orgId: org.orgId, senderId: sender.id } })
            store.put(now)
            setDialog(null)
          }}
        />
      )}
      {sender && dialog === 'delete' && (
        <ConfirmDialog
          name="connect-delete"
          danger
          title={t('specs.feedback.connect.delete.title', { name: sender.name })}
          description={<p>{t('specs.feedback.connect.delete.text')}</p>}
          confirmLabel={t('specs.feedback.connect.delete.open')}
          busyLabel={t('specs.feedback.connect.removing')}
          describe={senderProblem}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await unlessGone(client.call('specs.feedbackSenders.delete', { params: { orgId: org.orgId, senderId: sender.id } }))
            store.drop(sender.id)
            setDialog(null)
            go({ sender: null, open: null })
          }}
        />
      )}
    </ProjectFrame>
  )
}

/** A further application of the project: the staging copy, the shop in another country, a phone app. */
function AnotherDialog({ store, onClose, onMade }: { store: SendersStore; onClose(): void; onMade(made: FeedbackSender): void }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [wrong, setWrong] = useState<{ name?: string; address?: string }>({})
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const running = useRef(false)

  async function make() {
    if (running.current) return
    const read = address.trim() ? withAddress([], address) : { addresses: [] }
    const found = { ...(name.trim() ? {} : { name: t('specs.feedback.connect.settings.nameEmpty') }), ...('problem' in read ? { address: t(read.problem.key, read.problem.values) } : {}) }
    setWrong(found)
    setProblem(null)
    if ('problem' in read || found.name) return
    running.current = true
    setBusy(true)
    try {
      onMade(await store.make(name.trim(), read.addresses))
    } catch (error) {
      setProblem(senderProblem(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="connect-another"
      title={t('specs.feedback.connect.another.open')}
      description={<p>{t('specs.feedback.connect.another.text')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void make()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy}>{t(busy ? 'specs.feedback.connect.another.adding' : 'specs.feedback.connect.another.add')}</PrimaryButton>
        </>
      }
    >
      <TextField id="connect-another-name" label={t('specs.feedback.connect.settings.name')} hint={t('specs.feedback.connect.settings.nameHint')} value={name} maxLength={FEEDBACK_SENDER_LIMITS.nameChars} error={wrong.name ?? null} onChange={(event) => setName(event.target.value)} autoComplete="off" />
      <TextField id="connect-another-address" label={t('specs.feedback.connect.address.where')} hint={t('specs.feedback.connect.address.whereHint')} value={address} placeholder={t('specs.feedback.connect.address.example')} error={wrong.address ?? null} onChange={(event) => setAddress(event.target.value)} autoComplete="off" inputMode="url" />
      <FeedbackProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export default function ConnectPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project, controls) => <Connect key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />} />
}
