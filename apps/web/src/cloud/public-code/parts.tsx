/** Small pieces of the pages about public code (SCN-7): what came of a check, one place that is like public code, and what could not be read. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PublicCodeAction, PublicCodeCheck, PublicCodeHit } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { LINK } from '../looks'
import { publicCodeProblem } from './problems'
import { ACTION_KEYS, OUTCOME_KEYS, projectWords } from './words'

const PILL = 'inline-flex max-w-full items-center rounded-full px-2.5 py-0.5 text-label-sm font-medium'
const ACTION_LOOK: Readonly<Record<PublicCodeAction, string>> = { nothing: 'bg-sunken text-secondary', note: 'bg-sunken text-foreground', rewrite: 'bg-info-tint text-info' }
const OUTCOME_LOOK: Readonly<Record<PublicCodeCheck['outcome'], string>> = { free: 'bg-success-tint text-success', noted: 'bg-sunken text-foreground', rewrite: 'bg-info-tint text-info', held: 'bg-destructive-tint text-destructive' }

export function ActionMark({ action }: { action: PublicCodeAction }) {
  const { t } = useTranslation()
  return <span className={`${PILL} ${ACTION_LOOK[action]}`} data-rule={action}>{t(ACTION_KEYS[action])}</span>
}
export function OutcomeMark({ check: { outcome, state } }: { check: Pick<PublicCodeCheck, 'outcome' | 'state'> }) {
  const { t } = useTranslation()
  // what nobody compared is never called free
  const isUnknown = state === 'not_checked' && outcome !== 'held'
  return <span className={`${PILL} ${isUnknown ? 'bg-sunken text-secondary' : OUTCOME_LOOK[outcome]}`} data-outcome={isUnknown ? 'not_checked' : outcome}>{t(isUnknown ? 'web.publicCode.outcome.notChecked' : OUTCOME_KEYS[outcome])}</span>
}

/** The text of a key with parts of it set in another type. */
export function marked(text: string, marks: Readonly<Record<string, ReactNode>>): ReactNode[] {
  return text.split(/(\u0000\w+\u0000)/).map((part, n) => (part.startsWith('\u0000') ? <span key={n}>{marks[part.slice(1, -1)]}</span> : part))
}
/** What stands in the values of such a key. */
export const mark = (name: string): string => `\u0000${name}\u0000`

/** The first of the new lines, as a pull request shows them. */
export function NewLines({ hit }: { hit: PublicCodeHit }) {
  const { t } = useTranslation()
  if (hit.lines.length === 0) return null
  const width = String(hit.from + hit.lines.length - 1).length
  return (
    <div role="region" aria-label={t('web.publicCode.newLines', { file: written(hit.path) })} tabIndex={0} dir="ltr" className="w-full min-w-0 overflow-x-auto rounded-lg border border-border bg-sunken p-1.5 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-new-lines="">
      <div className="w-max min-w-full rounded bg-success-tint py-0.5 font-mono text-label-sm">
        {hit.lines.map((line, n) => (
          <div key={n} className="flex gap-2 px-2 whitespace-pre" data-line={hit.from + n}>
            <span aria-hidden="true" className="shrink-0 text-end text-secondary select-none tabular-nums" style={{ width: `${width}ch` }}>{hit.from + n}</span>
            <span aria-hidden="true" className="select-none">+</span>
            <span>{written(line)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

const isAddress = (url: string | null): url is string => url !== null && /^https:\/\/[^\s]+$/i.test(url)

/** One place of the new code, what it is like, and what the organisation wants there. */
export function HitView({ hit }: { hit: PublicCodeHit }) {
  const { t } = useTranslation()
  const place = (from: number, to: number) => (from > 0 ? t('web.publicCode.hit.lines', { from: formatNumber(from), to: formatNumber(to) }) : null)
  const theirs = [written(hit.theirPath), place(hit.theirFrom, hit.theirTo)].filter(Boolean).join(', ')
  const name = projectWords(hit.project)
  return (
    <li className="flex min-w-0 flex-col items-start gap-1.5 border-t border-border py-3 first:border-t-0" data-hit={written(hit.path)}>
      <p className="max-w-full min-w-0 text-label wrap-anywhere"><code className="font-mono">{written(hit.path)}</code>, {place(hit.from, hit.to)}: {t('web.publicCode.hit.alike', { number: formatNumber(hit.alike) })}</p>
      <NewLines hit={hit} />
      <dl className="grid max-w-full min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-label-sm">
        <dt className="text-secondary">{t('web.publicCode.file.project')}</dt>
        <dd className="wrap-anywhere" data-project="">{isAddress(hit.project.url) ? <a href={hit.project.url} target="_blank" rel="noopener noreferrer nofollow" className={LINK}>{name}</a> : name}</dd>
        <dt className="text-secondary">{t('web.publicCode.file.licence')}</dt><dd className="font-medium wrap-anywhere" data-licence="">{written(hit.project.licence)}</dd>
        {theirs !== '' && <><dt className="text-secondary">{t('web.publicCode.file.theirFile')}</dt><dd className="wrap-anywhere">{theirs}</dd></>}
        {hit.also.length > 0 && <><dt className="text-secondary">{t('web.publicCode.file.alsoIn')}</dt><dd className="wrap-anywhere">{hit.also.map((one) => `${projectWords(one)} (${written(one.licence)})`).join(', ')}</dd></>}
        <dt className="text-secondary">{t('web.publicCode.file.rule')}</dt><dd>{hit.isAllowed ? t('web.publicCode.allowed') : <ActionMark action={hit.action} />}</dd>
      </dl>
    </li>
  )
}

/** What could not be read, and a way to try again. */
export function NotRead({ error, reading, onRetry }: { error: unknown; reading: boolean; onRetry(): void }) {
  const { t } = useTranslation()
  const { key, values, silent } = publicCodeProblem(error)
  if (silent) return null
  return (
    <Notice>
      <span className="flex flex-wrap items-center justify-between gap-2" data-not-read="">
        <span className="min-w-0 wrap-anywhere">{t(key, values)}</span>
        <SecondaryButton onClick={onRetry} disabled={reading} className="min-h-9" data-try-again="">{t('cloud.common.tryAgain')}</SecondaryButton>
      </span>
    </Notice>
  )
}

/** Why something that somebody pressed did not happen. */
export const Refused = ({ error }: { error: unknown }): ReactNode => (error === null ? null : <div data-refused=""><RequestError problem={publicCodeProblem(error)} /></div>)
