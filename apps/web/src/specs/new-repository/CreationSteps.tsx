/**
 * The steps of a repository a person started from a template (SCP-9): open the host's page, let Nexgile see the new
 * repository where the GitHub App sees chosen ones only, connect it. GitHub's page has everything filled in; GitLab's
 * form cannot be, so each value has a copy button. **Not created?** says what the host's refusals mean and who can
 * help. The card stays until the repository is connected or given up; giving up changes nothing on the host.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectedRepositoryCreation, RepositoryCreation } from '@nexgile/platform-client'
import { Check, Copy, ExternalLink } from 'lucide-react'
import { formatRelative } from '../../format'
import { Notice, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { copyText } from '../components/copy-text'
import { SpecsProblemNotice } from '../components/parts'
import { selectAll } from '../feedback/connect/copy'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { codeOf } from '../../shell/errors'
import { hostName, newRepositoryProblem, type NewRepositoryProblem } from './model'

export function CreationSteps({ creation, client, params, focus, onConnected, onGone }: {
  creation: RepositoryCreation
  client: SpecsClient
  params: { orgId: string; projectId: string }
  /** Just started: the first step takes the focus. */
  focus: boolean
  onConnected(answer: ConnectedRepositoryCreation): void
  /** It was given up, here or by somebody else, or connected in another tab. */
  onGone(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [problem, setProblem] = useState<NewRepositoryProblem | null>(null)
  const [givingUp, setGivingUp] = useState(false)
  const first = useRef<HTMLAnchorElement>(null)
  const host = hostName(creation.provider)
  const at = creation.fullName.lastIndexOf('/')

  useEffect(() => {
    if (focus) first.current?.focus()
  }, [focus])

  async function connect() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onConnected(await client.call('specs.repositoryCreations.connect', { params: { ...params, creationId: creation.id }, body: {} }))
    } catch (error) {
      // a colleague connected it or gave it up a moment before
      if (codeOf(error) === 'not_found') return onGone()
      setProblem(newRepositoryProblem(error, host))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  const values: [string, string][] = creation.filled
    ? []
    : [
        [t('specs.newRepository.steps.valueTemplate'), creation.templateName],
        [t('specs.newRepository.steps.valueName'), creation.fullName.slice(at + 1)],
        [t('specs.newRepository.steps.valueGroup'), creation.fullName.slice(0, at)],
        ...(creation.description ? ([[t('specs.newRepository.steps.valueDescription'), creation.description]] as [string, string][]) : []),
      ]
  return (
    <article aria-labelledby={`${id}-name`} className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-background p-4" data-repository-creation={creation.fullName}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h4 id={`${id}-name`} className="font-mono text-label-sm font-semibold wrap-anywhere">{creation.fullName}</h4>
        <p className="text-label-sm text-foreground/70 wrap-anywhere">
          {creation.createdBy?.name
            ? t('specs.newRepository.steps.startedBy', { template: creation.templateName, name: creation.createdBy.name, when: formatRelative(creation.createdAt) })
            : t('specs.newRepository.steps.started', { template: creation.templateName, when: formatRelative(creation.createdAt) })}
        </p>
      </div>
      <ol className="flex flex-col gap-4">
        <Step n={1} title={t('specs.newRepository.steps.create', { host })}>
          <p>{creation.filled ? t('specs.newRepository.steps.createFilled', { host }) : t('specs.newRepository.steps.createTyped', { host })}</p>
          {values.length > 0 && (
            <dl className="flex min-w-0 flex-col gap-1.5" data-values-to-type="">
              {values.map(([label, value]) => <CopyValue key={label} label={label} value={value} />)}
            </dl>
          )}
          <a ref={first} href={creation.createUrl} target="_blank" rel="noopener noreferrer" className={`${SECONDARY_BUTTON_CLASS} w-fit gap-1.5`} data-open-host="">
            {t('specs.newRepository.steps.open', { host })}
            <ExternalLink aria-hidden="true" className="size-4" />
          </a>
        </Step>
        {creation.accessUrl && (
          <Step n={2} title={t('specs.newRepository.steps.access')}>
            <p>
              {t('specs.newRepository.steps.accessHelp')}{' '}
              <a href={creation.accessUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline underline-offset-4" data-access-link="">{t('specs.newRepository.steps.accessLink')}</a>
            </p>
          </Step>
        )}
        <Step n={creation.accessUrl ? 3 : 2} title={t('specs.newRepository.steps.connect')}>
          <p>{t(creation.provider === 'github' ? 'specs.newRepository.steps.connectHelp' : 'specs.newRepository.steps.connectHelpGitLab')}</p>
          {problem?.gone
            ? (
                <div className="flex flex-col items-start gap-2">
                  <Notice tone="info">{t('specs.newRepository.steps.gone')}</Notice>
                  <SecondaryButton onClick={onGone}>{t('specs.newRepository.steps.close')}</SecondaryButton>
                </div>
              )
            : (
                <>
                  {problem && (problem.retryable ? <div data-specs-problem={problem.key}><Notice>{t(problem.key, { ...problem.values, name: creation.fullName })}</Notice></div> : <SpecsProblemNotice problem={problem} />)}
                  <PrimaryButton onClick={() => void connect()} disabled={busy} aria-disabled={busy} className="w-fit" data-connect-new-repository="">
                    {busy ? t('specs.newRepository.steps.connecting') : problem ? t('specs.newRepository.steps.connectAgain') : t('specs.newRepository.steps.connectButton')}
                  </PrimaryButton>
                </>
              )}
        </Step>
      </ol>
      <details className="text-label-sm" data-not-created="">
        <summary className="w-fit cursor-pointer rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.newRepository.steps.notCreated')}</summary>
        <ul className="mt-2 flex list-disc flex-col gap-1 ps-5 text-foreground/70">
          <li>{t(creation.provider === 'github' ? 'specs.newRepository.steps.notAllowedGitHub' : 'specs.newRepository.steps.notAllowedGitLab')}</li>
          <li>{t('specs.newRepository.steps.nameTaken')}</li>
          <li>{t(creation.provider === 'github' ? 'specs.newRepository.steps.templateMissingGitHub' : 'specs.newRepository.steps.templateMissingGitLab', { template: creation.templateName })}</li>
        </ul>
      </details>
      <div><SecondaryButton onClick={() => setGivingUp(true)} disabled={busy} data-give-up="">{t('specs.newRepository.steps.giveUp')}</SecondaryButton></div>
      {givingUp && (
        <ConfirmDialog
          name="give-up-repository"
          title={t('specs.newRepository.steps.giveUpTitle', { name: creation.fullName })}
          description={<p>{t('specs.newRepository.steps.giveUpDescription', { host })}</p>}
          confirmLabel={t('specs.newRepository.steps.giveUp')}
          busyLabel={t('specs.newRepository.steps.givingUp')}
          describe={error => newRepositoryProblem(error, host)}
          onClose={() => setGivingUp(false)}
          onConfirm={async () => {
            await client.call('specs.repositoryCreations.cancel', { params: { ...params, creationId: creation.id } }).catch((error: unknown) => {
              // somebody else connected it or gave it up: it no longer waits either way
              if (!newRepositoryProblem(error, host).gone) throw error
            })
            onGone()
          }}
        />
      )}
    </article>
  )
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3">
      <span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-fill-selected text-caption font-semibold tabular-nums">{n}</span>
      <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm">
        <p className="pt-0.5 font-medium">{title}</p>
        {children}
      </div>
    </li>
  )
}

function CopyValue({ label, value }: { label: string; value: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<'yes' | 'byHand' | null>(null)
  const code = useRef<HTMLElement>(null)
  const copy = () =>
    Promise.resolve()
      .then(() => copyText(value))
      .then(() => setCopied('yes'), () => {
        selectAll(code.current)
        setCopied('byHand')
      })
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <dt className="text-foreground/70">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-1">
        <code ref={code} className="rounded bg-sunken px-1.5 py-0.5 wrap-anywhere" data-copy-value="">{value}</code>
        <button
          type="button"
          aria-label={copied === 'yes' ? t('specs.newRepository.steps.copied', { what: label }) : t('specs.newRepository.steps.copy', { what: label })}
          onClick={() => void copy()}
          className="grid size-7 shrink-0 place-items-center rounded-md hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {copied === 'yes' ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
        </button>
        <span role="status" className={copied === 'byHand' ? 'basis-full text-foreground/70' : 'sr-only'}>
          {copied === 'byHand' ? t('specs.feedback.connect.copy.byHand') : copied ? t('specs.newRepository.steps.copied', { what: label }) : ''}
        </span>
      </dd>
    </div>
  )
}
