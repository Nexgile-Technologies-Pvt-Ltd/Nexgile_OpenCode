/**
 * The rules of the team for one repository (PRQ-2): what was read of its files `REVIEW.md`, from which branch, and what of it did not fit; and the lines that are
 * proposed after people closed findings of one kind again and again. Nothing is written into the repository here: a line goes into a pull request.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpenCheck, FileText } from 'lucide-react'
import { REVIEW_LINE_MAX_CHARS, type ReviewKind, type ReviewOverviewRepository, type ReviewRules, type ReviewRuleState } from '@nexgile/platform-client'
import { isMergeRequestUrl, requestNumber } from '@nexgile/shared/threads/pull-requests'
import { formatNumber, formatRelative } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { apart, shortName } from '../../../shell/display'
import { hostNameKey } from '../../../shell/git-host-name'
import { platform } from '../../../shell/platform'
import { LoadFailed } from '../../components/LoadFailed'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsCard } from '../../components/SettingsCard'
import { SettingsDialog } from '../../components/SettingsDialog'
import { ListEmpty } from '../../components/SettingsList'
import { SettingsLoading } from '../../components/SettingsLoading'
import { useLoaded } from '../../components/use-loaded'
import { formatShortDateTime } from '../../format'
import { reportSettingsProblem } from '../../settings-crash'
import type { SettingsProblem } from '../../settings-errors'
import { HostLink, LINK } from './parts'
import { nameOfRepository, reviewSettingsProblem, type ReviewSettingsProblem } from './review-model'
import { useDrawnEachMinute } from '../../../shell/use-now'

/** The words for a file that was not read, or not to its end. */
const STATE_KEYS: Readonly<Partial<Record<ReviewRuleState, string>>> = {
  cut: 'web.settings.review.rules.state.cut',
  empty: 'web.settings.review.rules.state.empty',
  too_large: 'web.settings.review.rules.state.tooLarge',
  link: 'web.settings.review.rules.state.link',
  not_text: 'web.settings.review.rules.state.notText',
}

export interface RulesCardProps {
  orgId: string
  /** The repository whose rules are shown, and those that can be chosen. */
  repository: ReviewOverviewRepository
  choices: readonly ReviewOverviewRepository[]
  /** Whoever starts work decides about the lines; everybody else reads. */
  canDecide: boolean
  onChoose(repositoryId: string): void
  /** A line was taken or put off. */
  onDecided(): void
}

export function RulesCard({ orgId, repository, choices, canDecide, onChoose, onDecided }: RulesCardProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { state, reload, set } = useLoaded<ReviewRules>(`review-rules:${orgId}:${repository.repositoryId}`, () => platform.call('reviews.rules.get', { params: { orgId, repositoryId: repository.repositoryId } }))
  const rules = state.status === 'ready' ? state.data : null
  return (
    <SettingsCard
      id="review-rules"
      icon={BookOpenCheck}
      title={t('web.settings.review.rules.title', { name: shortName(nameOfRepository(repository.fullName), 60) })}
      subtitle={t('web.settings.review.rules.hint')}
      toolbar={
        <div className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end">
          {rules?.branch && <span className="max-w-full rounded-full border border-border px-2.5 py-0.5 text-label-sm wrap-anywhere" data-review-rules-branch="">{t('web.settings.review.rules.from', { branch: apart(rules.branch) })}</span>}
          {choices.length > 1 && (
            <select value={repository.repositoryId} aria-label={t('web.settings.review.rules.choose')} onChange={(event) => onChoose(event.target.value)} className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground sm:w-64 max-sm:h-11" data-review-rules-of="">
              {choices.map((r) => <option key={r.repositoryId} value={r.repositoryId}>{r.fullName}</option>)}
            </select>
          )}
        </div>
      }
    >
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="review-rules" />}
      {rules && (
        <>
          <Files rules={rules} host={t(hostNameKey(repository.provider as 'github'))} locale={locale} onRetry={reload} />
          <Kinds orgId={orgId} repository={repository} rules={rules} canDecide={canDecide} onChanged={(kind) => { set({ ...rules, kinds: rules.kinds.map((k) => (k.kind === kind.kind ? kind : k)) }); onDecided() }} />
        </>
      )}
    </SettingsCard>
  )
}

function Files({ rules, host, locale, onRetry }: { rules: ReviewRules; host: string; locale: string; onRetry(): void }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { files, branch, commit, readAt, problem } = rules
  // the one at the top of the repository first: it holds for everything
  const [first, ...rest] = files
  const read = readAt && (
    <p className="text-label-sm text-secondary">
      {t('web.settings.review.rules.readAt', { commit: commit?.slice(0, 7) ?? '', when: formatRelative(readAt, undefined, { locale }) })}
    </p>
  )
  return (
    <div className="flex min-w-0 flex-col gap-3" data-review-rules={problem ?? (files.length > 0 ? 'read' : 'none')}>
      {problem && (
        <div className="flex flex-col items-start gap-2">
          <Notice>{t(problem === 'access_lost' ? 'web.settings.review.rules.accessLost' : 'web.settings.review.rules.away', { host })}{readAt && <> {t('web.settings.review.rules.before', { at: formatShortDateTime(readAt, locale) ?? '' })}</>}</Notice>
          <SecondaryButton onClick={onRetry}>{t('cloud.common.retry')}</SecondaryButton>
        </div>
      )}
      {first ? (
        <>
          <RuleFile file={first} />
          {rest.length > 0 && (
            <div className="flex min-w-0 flex-col gap-2">
              <p className="text-label-sm font-medium">{t('web.settings.review.rules.folders', { count: rest.length, number: formatNumber(rest.length, { locale }) })}</p>
              {rest.map((file) => (
                <details key={file.path} className="min-w-0 rounded-md border border-border" data-review-rule-folder={file.path}>
                  <summary className="cursor-pointer px-3 py-2 font-mono text-caption wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent max-sm:min-h-11">{apart(file.path)}</summary>
                  <div className="px-3 pb-3"><RuleFile file={file} isNamed={false} /></div>
                </details>
              ))}
            </div>
          )}
          {!problem && read}
        </>
      ) : !problem && (
        branch === null
          ? <ListEmpty icon={FileText} title={t('web.settings.review.rules.noBranch')} />
          : <ListEmpty icon={FileText} title={t('web.settings.review.rules.none', { branch: apart(branch) })}>{t('web.settings.review.rules.noneHint')}</ListEmpty>
      )}
    </div>
  )
}

function RuleFile({ file: { path, state, text }, isNamed = true }: { file: ReviewRules['files'][number]; isNamed?: boolean }) {
  const { t } = useTranslation()
  const said = STATE_KEYS[state]
  return (
    <div className="flex min-w-0 flex-col gap-2" data-review-rule-file={path} data-state={state}>
      {isNamed && path !== 'REVIEW.md' && <p className="font-mono text-caption text-secondary wrap-anywhere">{apart(path)}</p>}
      {said && <p className="text-label-sm text-info">{t(said)}</p>}
      {text !== '' && <pre dir="auto" tabIndex={0} role="region" aria-label={t('web.settings.review.rules.textOf', { path: apart(path) })} className="max-h-80 min-w-0 overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-sunken p-3 font-mono text-caption wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{text}</pre>}
    </div>
  )
}

function Kinds({ orgId, repository, rules, canDecide, onChanged }: { orgId: string; repository: ReviewOverviewRepository; rules: ReviewRules; canDecide: boolean; onChanged(kind: ReviewKind): void }) {
  const { t } = useTranslation()
  const [adding, setAdding] = useState<ReviewKind | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  if (rules.kinds.length === 0) return null

  async function decide(kind: ReviewKind, state: 'later' | 'again') {
    if (busy !== null) return
    setBusy(kind.kind)
    setProblem(null)
    try {
      onChanged(await platform.call('reviews.kinds.update', { params: { orgId, repositoryId: repository.repositoryId }, body: { kind: kind.kind, state } }))
    } catch (error) {
      const found = reviewSettingsProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'automatic-review')
      setProblem(found)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="text-label font-semibold">{t('web.settings.review.kinds.title')}</h3>
      {problem && <ProblemNotice problem={problem} inline />}
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border text-label-sm">
        {rules.kinds.map((k) => <KindRow key={k.kind} kind={k} canDecide={canDecide} isBusy={busy !== null} onAdd={() => setAdding(k)} onDecide={(state) => void decide(k, state)} />)}
      </ul>
      {adding && <LineDialog orgId={orgId} repository={repository} kind={adding} branch={rules.branch ?? ''} onClose={() => setAdding(null)} onAdded={(kind) => { setAdding(null); onChanged(kind) }} />}
    </div>
  )
}

function KindRow({ kind: k, canDecide, isBusy, onAdd, onDecide }: { kind: ReviewKind; canDecide: boolean; isBusy: boolean; onAdd(): void; onDecide(state: 'later' | 'again'): void }) {
  const { t, i18n } = useTranslation()
  const place = useRef<HTMLLIElement>(null)
  const pressed = useRef(false)
  const name = apart(k.kind)
  // the button that was pressed goes with the state it was for: the focus stays in the row
  useEffect(() => {
    if (!pressed.current) return
    pressed.current = false
    if (!place.current?.contains(document.activeElement)) place.current?.focus()
  }, [k.state])
  const press = (what: () => void) => () => { if (isBusy) return; pressed.current = true; what() }
  const button = (words: string, what: () => void, mark: string, isMain = false) => (
    <button type="button" aria-disabled={isBusy || undefined} aria-label={t('web.settings.review.buttonOf', { button: words, name })} onClick={press(what)} className={`${isMain ? LINK : 'rounded-sm text-secondary underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'} min-h-6 max-sm:min-h-11`} data-review-kind-press={mark}>{words}</button>
  )
  const add = button(t('web.settings.review.kinds.add'), onAdd, 'add', true)
  const request = k.pullRequest && t(isMergeRequestUrl(k.pullRequest.url) ? 'web.settings.review.kinds.mergeRequest' : 'web.settings.review.kinds.pullRequest', { number: requestNumber(k.pullRequest.url, k.pullRequest.number) })
  const again = button(t('web.settings.review.kinds.again'), () => onDecide('again'), 'again')
  return (
    <li ref={place} tabIndex={-1} className="flex min-w-0 flex-col gap-1 px-3 py-2 outline-none" data-review-kind={k.kind} data-state={k.state}>
      <span className="wrap-anywhere">
        {t('web.settings.review.kinds.closed', { count: k.closed, number: formatNumber(k.closed, { locale: i18n.language || 'en' }), kind: name })}{' '}
        {k.state === 'again' ? t('web.settings.review.kinds.isWritten') : t('web.settings.review.kinds.notWritten')}
      </span>
      {k.state === 'asked' && (
        <span className="text-secondary wrap-anywhere">
          {k.pullRequest && request
            ? <>{t('web.settings.review.kinds.inPullRequest', { line: k.line })} <HostLink url={k.pullRequest.url} label={request} name="rules">{request}</HostLink></>
            : t('web.settings.review.kinds.inFile', { line: k.line })}
        </span>
      )}
      {canDecide && (
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {k.state !== 'asked' && add}
          {k.state === 'proposed' && button(t('web.settings.review.kinds.later'), () => onDecide('later'), 'later')}
          {k.state !== 'again' && again}
        </span>
      )}
    </li>
  )
}

/** The line as it will stand in the file, which the person may change first. */
function LineDialog({ orgId, repository, kind, branch, onAdded, onClose }: { orgId: string; repository: ReviewOverviewRepository; kind: ReviewKind; branch: string; onAdded(kind: ReviewKind): void; onClose(): void }) {
  const { t } = useTranslation()
  // the words of the code host
  const isMergeRequest = repository.provider === 'gitlab'
  const there = isMergeRequest ? 'web.settings.review.line.thereMergeRequest' : 'web.settings.review.line.there'
  const id = useId()
  const [line, setLine] = useState(kind.line)
  const [isAsked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [problem, setProblem] = useState<ReviewSettingsProblem | null>(null)
  const length = line.trim().length
  const wrong = length < 3 ? t('web.settings.review.line.short') : length > REVIEW_LINE_MAX_CHARS ? t('web.settings.review.line.long', { max: REVIEW_LINE_MAX_CHARS }) : null

  async function submit() {
    setAsked(true)
    if (wrong) return void document.getElementById(`${id}-line`)?.focus()
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onAdded(await platform.call('reviews.rules.add', { params: { orgId, repositoryId: repository.repositoryId }, body: { kind: kind.kind, line: line.trim() } }))
    } catch (error) {
      const found = reviewSettingsProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'automatic-review')
      setProblem(found)
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="review-line"
      wide
      title={t('web.settings.review.line.title')}
      description={<p className="wrap-anywhere">{t(isMergeRequest ? 'web.settings.review.line.textMergeRequest' : 'web.settings.review.line.text', { name: repository.fullName, branch })}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" aria-disabled={busy || undefined} data-review-line-send="">{t(busy ? 'web.settings.review.line.busy' : isMergeRequest ? 'web.settings.review.line.buttonMergeRequest' : 'web.settings.review.line.button')}</PrimaryButton>
        </>
      }
    >
      {problem && (
        <div className="flex flex-col gap-2" data-review-refused={problem.reason ?? ''}>
          <ProblemNotice problem={problem} inline />
          {problem.url && <p className="text-label-sm"><HostLink url={problem.url} label={t(there)}>{t(there)}</HostLink></p>}
        </div>
      )}
      <TextField id={`${id}-line`} label={t('web.settings.review.line.label')} hint={t('web.settings.review.line.hint')} error={isAsked ? wrong : null} value={line} disabled={busy} autoComplete="off" onChange={(event) => setLine(event.target.value)} className="w-full" data-review-line="" />
    </SettingsDialog>
  )
}
