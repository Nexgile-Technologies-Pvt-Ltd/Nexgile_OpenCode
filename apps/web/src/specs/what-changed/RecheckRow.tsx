/**
 * RUL-7: a feature on **What changed?**: what became of its code, what the agent said of its rules, and what a person can
 * say themselves. The suggestions are decided in the document; here they are named with what became of them.
 */
import { useTranslation } from 'react-i18next'
import type { FeatureRecheckItem, RecheckFinding } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { ChangedWords, wordings } from '../components/ChangedWords'
import { ShellLink } from '../components/parts'
import { shortSha } from '../design-docs/links-model'
import { suggestionHref } from '../paths'
import { codeWords, FINDING_WORDS, maySettle, stateKey, SUGGESTION_WORDS } from './model'

export interface RowActions {
  /** Whether the person may change anything here now. */
  mayLook: boolean
  busy: boolean
  onSettle(item: FeatureRecheckItem): void
  onTakeLines(item: FeatureRecheckItem): void
}

export function RecheckRow({ item, href, differenceHref, mayLook, busy, onSettle, onTakeLines }: { item: FeatureRecheckItem; href: string; differenceHref(number: number): string } & RowActions) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const { files, evidence } = item
  const title = item.feature.title
  const state = stateKey(item)
  const code = [
    ...(files.changed > 0 ? [t('specs.whatChanged.files.changed', n(files.changed))] : []),
    ...(files.moved > 0 ? [t('specs.whatChanged.files.moved', n(files.moved))] : []),
    ...(files.gone > 0 ? [t('specs.whatChanged.files.gone', n(files.gone))] : []),
  ]
  const failed = item.error === null || item.error === 'cut' || item.error === 'hidden' ? null : codeWords(item.error, true)
  const reason = item.reason === null || item.reason === 'first_look' || item.reason === 'no_code' ? null : codeWords(item.reason)
  return (
    <li className="flex min-w-0 flex-col gap-3 p-4 text-label-sm" data-recheck-feature={item.feature.name} data-recheck-verdict={item.verdict} data-recheck-state={item.state ?? ''} data-recheck-settled={item.settled}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <ShellLink href={href} className="min-w-0 text-label font-semibold wrap-anywhere underline-offset-2 hover:underline"><span {...nameProps(title, 160)} dir="auto" /></ShellLink>
        {state && <span className="shrink-0 rounded-sm border border-border px-1.5 py-0.5">{t(state)}</span>}
      </div>
      {(code.length > 0 || evidence.lost > 0 || item.verdict === 'changed') && (
        <div className="flex min-w-0 flex-col gap-0.5 text-foreground/70">
          {code.length > 0 && <p>{formatList(code, { locale })}</p>}
          {evidence.lost > 0 && <p>{t('specs.whatChanged.lost', n(evidence.lost))}</p>}
          {item.commits.map((c) => (
            <p key={c.repository} className="min-w-0 wrap-anywhere">{c.from === null ? t('specs.whatChanged.commit', { repository: c.repository, to: shortSha(c.to) }) : t('specs.whatChanged.commits', { repository: c.repository, from: shortSha(c.from), to: shortSha(c.to) })}</p>
          ))}
        </div>
      )}
      {reason && <p className="min-w-0 wrap-anywhere" data-recheck-reason={item.reason}>{item.verdict === 'changed' && `${t('specs.whatChanged.leftOut')} `}{t(reason.key, reason.values)}</p>}
      {failed && <p className="min-w-0 text-destructive wrap-anywhere" data-recheck-error={item.error}>{t(failed.key, failed.values)}</p>}
      {item.findings.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-3" aria-label={t('specs.whatChanged.findingsOf', { title })}>
          {item.findings.map((f, i) => <Finding key={i} finding={f} href={href} differenceHref={differenceHref} />)}
        </ul>
      )}
      {item.right > 0 && (
        <p data-recheck-right={item.right}>
          {t('specs.whatChanged.right', n(item.right))}
          {mayLook && item.rightWaiting > 0 && ` ${t('specs.whatChanged.take.help', n(item.rightWaiting))}`}
        </p>
      )}
      {item.unsaid.rules > 0 && (
        <div className="flex min-w-0 flex-col gap-1" data-recheck-unsaid={item.unsaid.rules}>
          <p className="font-medium">{t('specs.whatChanged.unsaid', n(item.unsaid.rules))}</p>
          <ul className="flex min-w-0 list-disc flex-col gap-1 ps-5">
            {item.unsaid.named.map((r, i) => <li key={i} className="min-w-0 wrap-anywhere" dir="auto">{r.ref && <span className="font-mono">{r.ref} </span>}{r.text}</li>)}
          </ul>
          {item.unsaid.rules > item.unsaid.named.length && <p>{t('specs.whatChanged.unsaidMore', n(item.unsaid.rules - item.unsaid.named.length))}</p>}
        </div>
      )}
      {item.error === 'cut' && <p className="min-w-0 wrap-anywhere" data-recheck-cut="">{t('specs.whatChanged.cut')}</p>}
      {item.error === 'hidden' && <p className="min-w-0 wrap-anywhere" data-recheck-hidden="">{t('specs.whatChanged.hidden')}</p>}
      {mayLook && (item.rightWaiting > 0 || maySettle(item)) && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {item.rightWaiting > 0 && <SecondaryButton disabled={busy} onClick={() => onTakeLines(item)} aria-label={t('specs.whatChanged.take.of', { ...n(item.rightWaiting), title })} data-recheck-take={item.rightWaiting}>{t('specs.whatChanged.take.button', n(item.rightWaiting))}</SecondaryButton>}
          {maySettle(item) && <SecondaryButton disabled={busy} onClick={() => onSettle(item)} aria-label={t('specs.whatChanged.settle.of', { title })} data-recheck-settle="">{t('specs.whatChanged.settle.button')}</SecondaryButton>}
        </div>
      )}
      {item.state === 'done' && item.settled && <p className="text-foreground/70">{t('specs.whatChanged.settled')}</p>}
    </li>
  )
}

const SAID_WORDS: Readonly<Record<NonNullable<RecheckFinding['asked'][number]['said']>, string>> = {
  new: 'specs.whatChanged.said.new',
  old: 'specs.whatChanged.said.old',
  other: 'specs.whatChanged.said.other',
  unknown: 'specs.whatChanged.said.unknown',
}

function Finding({ finding, href, differenceHref }: { finding: RecheckFinding; href: string; differenceHref(number: number): string }) {
  const { t, i18n } = useTranslation()
  const words = 'min-w-0 wrap-anywhere'
  const { before, after, suggestion, decided } = finding
  const nameOf = (p: { name: string | null }) => p.name ?? t('specs.members.unnamed')
  // nobody is asked any more once somebody decided the suggestion
  const asked = finding.asked.filter((p) => !p.said && suggestion?.status === 'pending')
  const answered = finding.asked.flatMap((p) => (p.said ? [{ ...p, said: p.said }] : []))
  const parts = wordings(before, after)
  return (
    <li className="flex min-w-0 flex-col gap-1 border-s-2 border-border ps-3" data-recheck-finding={finding.verdict} data-recheck-ref={finding.ref ?? ''}>
      <p className="font-medium">{t(FINDING_WORDS[finding.verdict])}{finding.ref && <> · <span className="font-mono">{finding.ref}</span></>}</p>
      {before !== null && <p className={words}><span className="text-foreground/70">{t('specs.whatChanged.finding.before')}</span> <span dir="auto"><ChangedWords parts={parts.before} /></span></p>}
      {after !== null && <p className={words}><span className="text-foreground/70">{t('specs.whatChanged.finding.after')}</span> <span dir="auto"><ChangedWords parts={parts.after} /></span></p>}
      {finding.why && <p className={words}><span className="text-foreground/70">{t('specs.whatChanged.finding.why')}</span> <span dir="auto">{finding.why}</span></p>}
      {asked.length > 0 && <p className={words} data-recheck-asked={asked.length}>{t('specs.whatChanged.finding.asked', { count: asked.length, names: formatList(asked.map(nameOf), { locale: i18n.language || 'en' }) })}</p>}
      {answered.map((p) => <p key={p.id} className={words} data-recheck-said={p.said}>{t(after === null && p.said === 'new' ? 'specs.whatChanged.said.gone' : SAID_WORDS[p.said], { name: nameOf(p) })}</p>)}
      <p className={words} data-recheck-suggestion={suggestion?.status ?? (decided ? 'decided' : 'none')}>
        {!suggestion && decided ? <>{t('specs.whatChanged.suggestion.decided')} <ShellLink href={differenceHref(decided)} className="underline underline-offset-2">{t('specs.whatChanged.suggestion.difference', { number: decided })}</ShellLink></> : !suggestion ? t('specs.whatChanged.suggestion.none') : suggestion.status === 'pending' ? <ShellLink href={suggestionHref(href, suggestion.id)} className="underline underline-offset-2">{t(SUGGESTION_WORDS.pending)}</ShellLink> : t(SUGGESTION_WORDS[suggestion.status])}
      </p>
    </li>
  )
}
