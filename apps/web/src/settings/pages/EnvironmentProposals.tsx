/**
 * "Write it for me" (MCH-4): an agent reads a repository, writes the description of its environment, tries it on machines and opens a pull request
 * with what went well. This card says what it does now, what it tried and what came of it, for who looks after environments; a person merges.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, ExternalLink, WandSparkles } from 'lucide-react'
import { ENVIRONMENT_PROPOSAL_LIMITS, ENVIRONMENTS_LIMITS, isActiveProposal, plainSizeOf, type EnvironmentProposalTry, type EnvironmentProposalView, type PlainResourceClassName } from '@nexgile/platform-client'
import { browserTimeZone, formatDollars, formatNumber } from '../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { nameProps } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { ListCount } from '../components/SettingsList'
import { SettingsDialog } from '../components/SettingsDialog'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { formatShortDateTime } from '../format'
import { settingsPath } from '../registry'
import { MachineFields, Refusal, RepositoryChoice, useSend } from './EnvironmentDialogs'
import { BuildLog } from './EnvironmentLog'
import { mayTryAgain, openProposal, proposalFailure, proposalName, proposalProblem, proposalSaid, proposalState, tryResult } from './environment-proposals-model'
import { ACTIVE_REFRESH_MS, builtText, failureKey, folderFault, IDLE_REFRESH_MS, TONES, tookText, type EnvironmentProblemWords } from './environments-model'

/** How many stand there without a click: they stay for a month. */
const FIRST_SHOWN = 5
const LINK = 'rounded-sm text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** What the window begins with: a repository that has no file yet, or the one of a proposal that did not work. */
export interface WriteFor {
  repository?: { id: string; fullName: string }
  folder?: string
  size?: PlainResourceClassName
}

export function EnvironmentProposals({ asked, writeFor, onWrite, onShow, onAdded, onShowEnvironment }: {
  /** The proposal that the address names. */
  asked: string | null
  /** The window is open for this. */
  writeFor: WriteFor | null
  onWrite(what: WriteFor | null): void
  onShow(proposal: string | null): void
  /** An environment came of one: the list has to be read again. */
  onAdded(): void
  onShowEnvironment(id: string): void
}) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const list = useLoaded(`environment-proposals:${orgId}`, () => platform.call('environments.proposals.list', { params: { orgId } }))
  const answer = list.state.status === 'ready' ? list.state.data : null
  const items = answer?.items ?? []
  usePeriodicRefresh(list.refresh, items.some(p => isActiveProposal(p.state)) ? ACTIVE_REFRESH_MS : IDLE_REFRESH_MS)
  const [all, setAll] = useState(false)
  // Which one stands open; undefined: none was yet, so one that is worked on opens by itself. It stays open when it ends: somebody watches it
  const [picked, setPicked] = useState<string | null | undefined>(undefined)
  const [deleting, setDeleting] = useState<EnvironmentProposalView | null>(null)
  const first = openProposal(items, asked)
  const open = picked === undefined ? first : picked
  useEffect(() => {
    if (first !== null) setPicked(before => (before === undefined ? first : before))
  }, [first])
  // The link of a message can be followed while the page is there
  useEffect(() => {
    if (asked !== null) setPicked(asked)
  }, [asked])
  const shown = all ? items : items.filter((p, index) => index < FIRST_SHOWN || p.id === open || isActiveProposal(p.state))
  const added = answer ? items.filter(p => p.addedId !== null).length : null
  const seen = useRef(added)
  useEffect(() => {
    if (added !== null && seen.current !== null && added > seen.current) onAdded()
    if (added !== null) seen.current = added
  }, [added, onAdded])
  const card = useRef<HTMLDivElement>(null)
  // A link names one: it is brought into sight once, not at each new answer
  const [isShown, setShown] = useState(false)
  useEffect(() => {
    if (isShown || !answer || asked === null) return
    setShown(true)
    card.current?.querySelector(`[data-proposal="${CSS.escape(asked)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [answer, asked, isShown])

  const put = (proposal: EnvironmentProposalView) => {
    if (answer) list.set({ ...answer, items: items.some(p => p.id === proposal.id) ? items.map(p => (p.id === proposal.id ? proposal : p)) : [proposal, ...items] })
    list.refresh()
  }
  const show = (id: string | null) => {
    setPicked(id)
    onShow(id)
  }

  return (
    <div ref={card} className="contents">
      {list.state.status === 'error' && <LoadFailed error={list.state.error} onRetry={list.reload} name="environment-proposals" />}
      {answer && asked !== null && !items.some(p => p.id === asked) && <Notice tone="info">{t('web.settings.environments.write.gone')}</Notice>}
      {items.length > 0 && (
        <SettingsCard id="settings-environment-proposals" title={<>{t('web.settings.environments.write.list')}<ListCount count={items.length} /></>} icon={WandSparkles}>
          <ul className="flex flex-col divide-y divide-border" aria-labelledby="settings-environment-proposals">
            {shown.map(p => (
              <Proposal
                key={p.id}
                proposal={p}
                isOpen={p.id === open}
                onToggle={() => show(p.id === open ? null : p.id)}
                onChanged={put}
                onStale={list.refresh}
                onAgain={() => onWrite({ repository: p.repository, folder: p.folder, size: p.resourceClass })}
                onDelete={() => setDeleting(p)}
                onShowEnvironment={onShowEnvironment}
              />
            ))}
          </ul>
          {shown.length < items.length && <div><SecondaryButton className="!text-label-sm" onClick={() => setAll(true)}>{t('web.settings.environments.write.showAll', { number: formatNumber(items.length) })}</SecondaryButton></div>}
        </SettingsCard>
      )}
      {deleting && (
        <ConfirmDialog
          name="delete-environment-proposal"
          danger
          title={t('web.settings.environments.write.deleteTitle')}
          description={<p>{t(deleting.pullRequest?.state === 'open' ? 'web.settings.environments.write.deleteOpen' : 'web.settings.environments.write.deleteText')}</p>}
          confirmLabel={t('web.settings.environments.delete')}
          busyLabel={t('web.settings.environments.deleting')}
          describe={proposalProblem}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await platform.call('environments.proposals.delete', { params: { orgId, proposalId: deleting.id } })
            if (answer) list.set({ ...answer, items: items.filter(p => p.id !== deleting.id) })
            setDeleting(null)
            show(null)
            list.refresh()
          }}
        />
      )}
      {writeFor && (
        <WriteDialog
          orgId={orgId}
          orgSlug={slug}
          what={writeFor}
          hasModel={answer?.hasModel ?? true}
          onClose={() => onWrite(null)}
          onBegun={(proposal) => {
            onWrite(null)
            put(proposal)
            show(proposal.id)
          }}
          onShow={(id) => {
            onWrite(null)
            list.refresh()
            show(id)
          }}
        />
      )}
    </div>
  )
}

const TONE_PILL = 'inline-block shrink-0 rounded-full px-2.5 py-0.5 text-caption font-medium'

/** One of them: its name, its state and when; open, everything that was tried. */
function Proposal({ proposal: p, isOpen, onToggle, onChanged, onStale, onAgain, onDelete, onShowEnvironment }: {
  proposal: EnvironmentProposalView
  isOpen: boolean
  onToggle(): void
  onChanged(proposal: EnvironmentProposalView): void
  onStale(): void
  onAgain(): void
  onDelete(): void
  onShowEnvironment(id: string): void
}) {
  const { t, i18n } = useTranslation()
  const { orgId } = useCurrentOrg()
  const locale = i18n.language || 'en'
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<EnvironmentProblemWords | null>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const state = proposalState(p)
  const isActive = isActiveProposal(p.state)
  const Icon = isOpen ? ChevronDown : ChevronRight
  const stop = async () => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      onChanged((await platform.call('environments.proposals.stop', { params: { orgId, proposalId: p.id } })).proposal)
    } catch (error) {
      setProblem(proposalProblem(error))
      onStale()
    } finally {
      setBusy(false)
      // The button is locked or gone now
      toggle.current?.focus()
    }
  }
  return (
    <li className="flex min-w-0 flex-col gap-3 py-3 first:pt-0 last:pb-0" data-proposal={p.id} data-proposal-state={p.state}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <button ref={toggle} type="button" aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} onClick={onToggle} className="flex min-w-0 flex-1 basis-48 items-start gap-2 rounded-sm text-left text-label-sm font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-tertiary" />
          <span id={`${id}-name`} className="min-w-0 [overflow-wrap:anywhere]" {...nameProps(proposalName(p), 300)} />
        </button>
        <span className={`${TONE_PILL} ${TONES[state.tone]}`} data-proposal-pill={state.tone}>{t(state.key)}</span>
        <time className="text-caption text-tertiary" dateTime={p.endedAt ?? p.askedAt} title={formatShortDateTime(p.endedAt ?? p.askedAt, locale) ?? undefined}>{builtText(p.endedAt ?? p.askedAt, serverNow(), locale)}</time>
      </div>
      {isOpen && (
        <div id={id} className="flex min-w-0 flex-col gap-4 ps-6 text-label-sm max-sm:ps-0">
          <ProblemNotice problem={problem} inline />
          <p role="status" className={isActive ? 'font-medium text-info' : 'text-secondary'} data-proposal-said="">
            {proposalSaid(p, at => builtText(at, serverNow(), locale)).map(one => t(one.key, one.values)).join(' ')}
          </p>
          {p.failure && (
            <Notice>
              <span className="font-medium" data-proposal-failure={p.failure}>{t(proposalFailure(p.failure))}</span>
              {p.message && <span className="mt-1 block [overflow-wrap:anywhere]">{p.message}</span>}
            </Notice>
          )}
          {p.hosts.length > 0 && <Hosts hosts={p.hosts} />}
          {p.tries.length > 0 && <Tries proposal={p} />}
          {p.text !== null && <Written proposal={p} />}
          <p className="text-caption text-tertiary">
            {[
              p.askedBy?.displayName ? t('web.settings.environments.write.askedBy', { name: p.askedBy.displayName }) : null,
              p.questions > 0 ? t('web.settings.environments.write.cost', { count: p.questions, model: p.model ?? '', cost: formatDollars(p.usd, { locale }) }) : null,
            ].filter(Boolean).join(' · ')}
          </p>
          <div role="group" aria-labelledby={`${id}-name`} className="flex flex-wrap items-center gap-2">
            {p.pullRequest && (
              <a href={p.pullRequest.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border px-3 font-medium hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-proposal-pull-request={p.pullRequest.number}>
                {t('web.settings.environments.write.openPullRequest', { number: p.pullRequest.number })}
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </a>
            )}
            {p.addedId && <SecondaryButton className="!px-3 !text-label-sm" onClick={() => onShowEnvironment(p.addedId!)}>{t('web.settings.environments.write.showEnvironment')}</SecondaryButton>}
            {isActive && <SecondaryButton className="!px-3 !text-label-sm" disabled={busy || p.stopping} onClick={() => void stop()} data-proposal-stop="">{t(p.stopping ? 'web.settings.environments.stopping' : 'web.settings.environments.stop')}</SecondaryButton>}
            {mayTryAgain(p) && <SecondaryButton className="!px-3 !text-label-sm" onClick={onAgain} data-proposal-again="">{t('web.settings.environments.write.again')}</SecondaryButton>}
            {!isActive && <DangerButton className="!px-3 !text-label-sm" onClick={onDelete} data-proposal-delete="">{t('web.settings.environments.delete')}</DangerButton>}
          </div>
        </div>
      )}
    </li>
  )
}

/** Addresses that somebody has to allow first: the agent never does it. */
function Hosts({ hosts }: { hosts: readonly string[] }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  return (
    <div className="flex flex-col gap-1" data-proposal-hosts="">
      <p>{t('web.settings.environments.write.hosts')} <ShellLink href={settingsPath(slug, 'network')} className={LINK}>{t('web.settings.environments.write.openNetwork')}</ShellLink></p>
      <ul className="flex list-disc flex-col ps-5">{hosts.map(host => <li key={host}><code className="font-mono text-caption [overflow-wrap:anywhere]">{host}</code></li>)}</ul>
    </div>
  )
}

/** Every text that was tried, what was changed since the one before, how it ended, and what its machine printed. */
function Tries({ proposal: p }: { proposal: EnvironmentProposalView }) {
  const { t, i18n } = useTranslation()
  const { orgId } = useCurrentOrg()
  const locale = i18n.language || 'en'
  const id = useId()
  const [log, setLog] = useState<number | null>(null)
  const row = (one: EnvironmentProposalTry, index: number) => {
    const result = tryResult(one.result)
    return (
      <li key={one.number} className="flex min-w-0 flex-col gap-1 border-b border-border py-2 last:border-b-0" data-try={index + 1} data-try-result={one.result}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span id={`${id}-try-${one.number}`} className="font-medium">{t('web.settings.environments.write.try.number', { number: index + 1 })}</span>
          <span className={`${TONE_PILL} ${TONES[result.tone]}`}>{t(result.key)}</span>
          {one.seconds !== null && <span className="text-secondary">{tookText(one.seconds, locale)}</span>}
          {p.environmentId && (
            <button type="button" className={LINK} aria-expanded={log === one.number} onClick={() => setLog(log === one.number ? null : one.number)} aria-label={t(log === one.number ? 'web.settings.environments.write.try.logHide' : 'web.settings.environments.write.try.logShow', { number: index + 1 })} data-try-log="">
              {t(log === one.number ? 'web.settings.environments.logHide' : 'web.settings.environments.logShow')}
            </button>
          )}
        </div>
        {one.changed && <p className="[overflow-wrap:anywhere]">{one.changed}</p>}
        {one.failure && <p className="text-secondary [overflow-wrap:anywhere]">{t(failureKey(one.failure))}{one.message && <> {one.message}</>}</p>}
        {one.text !== p.text && (
          <details>
            <summary aria-describedby={`${id}-try-${one.number}`} className="cursor-pointer text-secondary">{t('web.settings.environments.write.try.text')}</summary>
            <Text text={one.text} label={t('web.settings.environments.write.try.textOf', { number: index + 1 })} />
          </details>
        )}
        {log === one.number && p.environmentId && <TryLog orgId={orgId} environmentId={p.environmentId} number={one.number} />}
      </li>
    )
  }
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1">
      <h3 id={id} className="font-semibold">{t('web.settings.environments.write.tries')}</h3>
      <ol className="flex min-w-0 flex-col">{p.tries.map(row)}</ol>
    </section>
  )
}

/** The log of one build of the hidden environment. The names of its steps come with the build. */
function TryLog({ orgId, environmentId, number }: { orgId: string; environmentId: string; number: number }) {
  const { t } = useTranslation()
  const [step, setStep] = useState<number | null>(null)
  const answer = useLoaded(`environment-build:${environmentId}:${number}`, () => platform.call('environments.builds.get', { params: { orgId, environmentId, number } }))
  if (answer.state.status === 'loading') return <p className="text-secondary">{t('web.settings.environments.write.try.logLoading')}</p>
  if (answer.state.status === 'error') return <LoadFailed error={answer.state.error} onRetry={answer.reload} name="environment-try" />
  const { build, details } = answer.state.data
  return details && <BuildLog orgId={orgId} environmentId={environmentId} build={build} steps={details.steps} step={step} onStep={setStep} />
}

/** The newest text and why it says what it says. It can be copied: also what did not work saves somebody the beginning. */
function Written({ proposal: p }: { proposal: EnvironmentProposalView }) {
  const { t } = useTranslation()
  const id = useId()
  const [copied, setCopied] = useState<'copied' | 'failed' | null>(null)
  const copy = () => {
    setCopied(null)
    const written = navigator.clipboard?.writeText(p.text ?? '') ?? Promise.reject(new Error('no clipboard'))
    written.then(() => setCopied('copied'), () => setCopied('failed'))
  }
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2" data-proposal-text="">
      <div className="flex flex-wrap items-center gap-3">
        <h3 id={id} className="font-semibold">{t('web.settings.environments.descriptionLabel')}</h3>
        <button type="button" className={LINK} onClick={copy}>{t('web.sso.copy')}</button>
        <span role="status" className="text-secondary">{copied && t(copied === 'copied' ? 'web.settings.environments.write.copied' : 'cloud.common.copyFailed')}</span>
      </div>
      <Text text={p.text ?? ''} label={t('web.settings.environments.descriptionLabel')} />
      {p.reasons.length > 0 && (
        <>
          <h4 id={`${id}-why`} className="font-medium">{t('web.settings.environments.write.why')}</h4>
          <ul aria-labelledby={`${id}-why`} className="flex list-disc flex-col gap-1 ps-5 text-secondary">{p.reasons.map((reason, index) => <li key={index} className="[overflow-wrap:anywhere]">{reason}</li>)}</ul>
        </>
      )}
    </section>
  )
}

const Text = ({ text, label }: { text: string; label: string }) => (
  <pre tabIndex={0} role="region" aria-label={label} className="mt-1 max-h-96 overflow-auto rounded-md border border-border bg-sunken p-3 font-mono text-caption">{text}</pre>
)

function WriteDialog({ orgId, orgSlug, what, hasModel, onClose, onBegun, onShow }: { orgId: string; orgSlug: string; what: WriteFor; hasModel: boolean; onClose(): void; onBegun(proposal: EnvironmentProposalView): void; onShow(id: string): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [repositoryId, setRepositoryId] = useState<string | null>(what.repository?.id ?? null)
  const [folder, setFolder] = useState(what.folder ?? '')
  const [size, setSize] = useState<PlainResourceClassName>(plainSizeOf(what.size ?? 'medium'))
  const [timeZone, setTimeZone] = useState(() => browserTimeZone() ?? 'UTC')
  const { busy, problem, send, forget } = useSend(proposalProblem)
  const fault = folderFault(folder)
  const isReady = hasModel && !fault && repositoryId !== null
  const change = <T,>(set: (value: T) => void) => (value: T) => {
    set(value)
    forget()
  }
  const begin = () => send(async () => {
    const { proposal } = await platform.call('environments.proposals.create', { params: { orgId }, body: { repositoryId: repositoryId!, ...(folder.trim() ? { folder: folder.trim() } : {}), resourceClass: size, timeZone } })
    onBegun(proposal)
  })
  return (
    <SettingsDialog
      name="write-environment"
      wide="lg"
      title={t('web.settings.environments.write.button')}
      description={<p>{t('web.settings.environments.write.text', { count: ENVIRONMENT_PROPOSAL_LIMITS.tries })}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => { if (isReady) void begin() }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !isReady}>{t(busy ? 'web.settings.environments.asking' : 'web.settings.environments.write.start')}</PrimaryButton>
        </>
      }
    >
      {!hasModel && <Notice tone="info">{t('web.settings.environments.write.failure.noModel')} <ShellLink href={settingsPath(orgSlug, 'ai')} className={LINK}>{t('web.settings.environments.write.openAi')}</ShellLink></Notice>}
      {what.repository
        ? <p className="flex flex-col gap-1 text-label-sm"><span className="font-medium">{t('web.settings.environments.repository')}</span><span className="[overflow-wrap:anywhere]" {...nameProps(what.repository.fullName, 200)} /></p>
        : <RepositoryChoice orgId={orgId} orgSlug={orgSlug} value={repositoryId} busy={busy} onPick={change(setRepositoryId)} />}
      <TextField id={`${id}-folder`} label={t('web.settings.environments.folder')} hint={t('web.settings.environments.folderHint')} error={fault ? t(fault) : null} value={folder} disabled={busy} autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={ENVIRONMENTS_LIMITS.folderChars} className="w-full font-mono" data-environment-field="folder" onChange={event => change(setFolder)(event.target.value)} />
      <MachineFields size={size} timeZone={timeZone} busy={busy} onSize={change(setSize)} onTimeZone={change(setTimeZone)} />
      <p className="text-label-sm text-secondary">{t('web.settings.environments.write.most', { count: ENVIRONMENT_PROPOSAL_LIMITS.questions, cost: formatDollars(ENVIRONMENT_PROPOSAL_LIMITS.usd, { locale: i18n.language, short: true }) })}</p>
      <Refusal problem={problem}>
        {problem?.there && <SecondaryButton onClick={() => onShow(problem.there!)}>{t('web.settings.environments.showThere')}</SecondaryButton>}
      </Refusal>
    </SettingsDialog>
  )
}
