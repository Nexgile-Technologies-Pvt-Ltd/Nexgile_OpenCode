/**
 * PRQ-1: one finding of the automatic review: how bad it is, how sure, why, how it goes wrong, and the lines that would stand in place of its own. A person
 * takes the change over at the code host (one press there commits it in their name), gives it to an agent, or says that it is no problem.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { ReviewFinding } from '@nexgile/platform-client'
import { requestHostName, requestNumber } from '@nexgile/shared/threads/pull-requests'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { Info_Badge, type BadgeColor } from '@/components/info/Info_Badge'
import { Button } from '@/components/ui/button'
import { apart } from '../../shell/display'
import { isBeingFixed } from './review-store'
import { CERTAINTY_KEYS, changeLines, fixKey, keyAt, SEVERITY_KEYS, type ChangeLine, type ReviewProblem } from './review-words'
import { Words } from './Words'

const SEVERITY_COLORS: Readonly<Record<ReviewFinding['severity'], BadgeColor>> = { must: 'destructive', should: 'warning', note: 'default' }

export interface FindingCardProps {
  finding: ReviewFinding
  /** The page of the pull request. */
  url: string
  /** The pull request can still change. */
  isOpen: boolean
  /** What this person may do; without it the card only shows. */
  onStatus?: ((status: 'open' | 'closed') => Promise<ReviewProblem | null>) | undefined
  /** Left out while no agent can be sent from outside. */
  onFix?: (() => Promise<ReviewProblem | null>) | undefined
}

export function FindingCard({ finding, url, isOpen, onStatus, onFix }: FindingCardProps) {
  const { t } = useTranslation()
  const host = requestHostName(url)
  const id = useId()
  const card = useRef<HTMLLIElement>(null)
  const [busy, setBusy] = useState<'status' | 'fix' | null>(null)
  const [problem, setProblem] = useState<ReviewProblem | null>(null)
  const pressed = useRef(false)
  // the button that was pressed is gone now: the card takes the focus, so that the next Tab goes on from here
  useEffect(() => {
    if (busy !== null || !pressed.current) return
    pressed.current = false
    if (isFocusLost()) card.current?.focus()
  }, [busy, finding])
  const run = async (what: 'status' | 'fix', work: () => Promise<ReviewProblem | null>) => {
    if (busy) return
    setBusy(what)
    setProblem(null)
    const refused = await work()
    pressed.current = true
    setProblem(refused?.silent ? null : refused)
    setBusy(null)
  }
  const isDone = finding.status !== 'open'
  const place = `${finding.path}:${finding.startLine !== null && finding.startLine !== finding.line ? `${finding.startLine}-` : ''}${finding.line}`
  // a host may have the change only as words, for instance one of several lines; who may change nothing here gets the way there, and no button that says so (#2296)
  const canTake = isOpen && !isDone && onStatus !== undefined && finding.suggestion !== null && finding.canTake !== false
  const canFix = isOpen && !isDone && onFix !== undefined && !isBeingFixed(finding) && finding.fix?.pullRequest?.state !== 'open'
  return (
    <li ref={card} tabIndex={-1} aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-1.5 rounded-md bg-raised px-3 py-2.5 text-label-sm inset-ring inset-ring-border focus-visible:outline-2 focus-visible:outline-accent" data-review-finding={finding.id} data-finding-status={finding.status}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <code dir="ltr" className="min-w-0 flex-1 basis-40 font-mono text-mono-ui wrap-anywhere text-secondary">{place}</code>
        {finding.status === 'solved' ? (
          <Info_Badge color="success">{finding.solvedSha ? t('cloud.review.solvedIn', { commit: finding.solvedSha.slice(0, 7) }) : t('cloud.review.solved')}</Info_Badge>
        ) : finding.status === 'closed' ? (
          <Info_Badge color="muted">{t('cloud.review.closed')}</Info_Badge>
        ) : (
          <>
            <Info_Badge color={SEVERITY_COLORS[finding.severity]}>{t(SEVERITY_KEYS[finding.severity])}</Info_Badge>
            <span className="text-tertiary">{t(CERTAINTY_KEYS[finding.certainty])}</span>
          </>
        )}
      </div>
      <p id={`${id}-title`} dir="auto" className={isDone ? 'wrap-anywhere text-secondary' : 'text-label font-medium wrap-anywhere text-foreground'}><Words text={finding.title} /></p>
      {!isDone && (
        <>
          <p dir="auto" className="whitespace-pre-line wrap-anywhere text-foreground"><Words text={finding.reason} /></p>
          {finding.failure && <p dir="auto" className="whitespace-pre-line wrap-anywhere text-secondary"><Words text={finding.failure} /></p>}
          {finding.rule && <p dir="auto" className="wrap-anywhere text-secondary" data-finding-rule="">{t('cloud.review.rules.breaks', { rule: apart(finding.rule.text), path: apart(finding.rule.path) })}</p>}
          <Lines lines={changeLines(finding)} label={t(finding.suggestion === null ? 'cloud.review.code' : 'cloud.review.change')} isChange={finding.suggestion !== null} />
        </>
      )}
      {finding.fix && (
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-secondary" data-finding-fix={finding.fix.state}>
          <span>{t(fixKey(finding.fix))}</span>
          {finding.fix.pullRequest && <Out href={finding.fix.pullRequest.url}>{t(keyAt(finding.fix.pullRequest.url, 'cloud.review.fix.pullRequest'), { number: requestNumber(finding.fix.pullRequest.url, finding.fix.pullRequest.number) })}</Out>}
          {finding.fix.link && <Out href={finding.fix.link}>{t('cloud.review.fix.thread')}</Out>}
        </p>
      )}
      {problem && <p role="alert" className="wrap-anywhere text-destructive">{t(keyAt(url, problem.key), problem.values)}</p>}
      <div role="group" aria-labelledby={`${id}-title`} className="flex min-w-0 flex-wrap items-center gap-1.5 empty:hidden">
        {canTake && finding.url && (
          <Button asChild size="sm" variant="primary" className="max-sm:min-h-11">
            <a href={finding.url} target="_blank" rel="noopener noreferrer" title={t('cloud.review.takeHint', { host })} data-finding-take="">
              {t('cloud.review.take')}
              <ExternalLink aria-hidden="true" className="size-3.5" />
              <span className="sr-only">{t('cloud.review.newTab', { host })}</span>
            </a>
          </Button>
        )}
        {canFix && (
          <Button size="sm" variant="secondary" className="max-sm:min-h-11" disabled={busy !== null} aria-busy={busy === 'fix' || undefined} title={t(keyAt(url, 'cloud.review.fix.hint'))} onClick={() => void run('fix', onFix)} data-finding-give="">
            {t(busy === 'fix' ? 'cloud.review.fix.busy' : 'cloud.review.fix.button')}
          </Button>
        )}
        {isOpen && onStatus && finding.status === 'open' && (
          <Button size="sm" variant="secondary" className="max-sm:min-h-11" disabled={busy !== null} aria-busy={busy === 'status' || undefined} title={t('cloud.review.closeHint')} onClick={() => void run('status', () => onStatus('closed'))} data-finding-close="">
            {t('cloud.review.close')}
          </Button>
        )}
        {isOpen && onStatus && finding.status === 'closed' && (
          <Button size="sm" variant="ghost" className="max-sm:min-h-11" disabled={busy !== null} aria-busy={busy === 'status' || undefined} onClick={() => void run('status', () => onStatus('open'))} data-finding-open="">
            {t('cloud.review.reopen')}
          </Button>
        )}
        {finding.url && !canTake && <Out href={finding.url}>{t('cloud.review.openAt', { host })}</Out>}
      </div>
    </li>
  )
}

/** A link to another page, in a tab of its own. */
function Out({ href, children }: { href: string; children: string }) {
  if (!/^https?:\/\//.test(href)) return null
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-xs text-accent underline-offset-2 hover:underline max-sm:min-h-11">
      {children}
      <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
    </a>
  )
}

/** On a phone the lines wrap, as those of the change do: what is new in one stands often at its end. */
function Lines({ lines, label, isChange }: { lines: readonly ChangeLine[]; label: string; isChange: boolean }) {
  const { t } = useTranslation()
  if (lines.length === 0) return null
  return (
    <div role="group" aria-label={label} tabIndex={0} dir="ltr" className="max-h-72 overflow-auto rounded-md bg-fill-hover py-1 font-mono text-mono-ui focus-visible:outline-2 focus-visible:outline-accent" data-finding-lines="">
      <div className="w-max min-w-full max-sm:w-auto">
        {lines.map((line, i) => (
          <div key={i} className={isChange ? (line.kind === 'old' ? 'flex bg-destructive-tint' : 'flex bg-success-tint') : 'flex'}>
            <span aria-hidden="true" className="w-10 shrink-0 pr-2 text-right text-tertiary tabular-nums select-none">{line.number}</span>
            {isChange && (
              <>
                <span aria-hidden="true" className="w-4 shrink-0 select-none">{line.kind === 'old' ? '−' : '+'}</span>
                <span className="sr-only">{t(line.kind === 'old' ? 'cloud.review.lineOld' : 'cloud.review.lineNew')}</span>
              </>
            )}
            <span className="min-w-0 pr-3 whitespace-pre max-sm:whitespace-pre-wrap max-sm:wrap-anywhere">{line.text || ' '}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
