/**
 * OLD-3: the lines of code that a rule rests on, for whoever has to say which of its texts is right: two agents may have said two
 * things of them. They are read at the Git host when the rule comes into sight, not with the list, and each place keeps its way there.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RULE_VERDICT_LIMITS, type RuleCodeError, type RuleVerdictCode, type RuleVerdictView } from '@nexgile/platform-client'
import { usePageSearch } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import { useLoaded } from '../releases/useFrozenRelease'
import { codeHost, withoutSharedIndent } from '../sources/model'
import { specsProblem } from '../specs-errors'

const ERROR_KEYS = {
  not_yours: 'specs.codeSort.codeNotYours',
  hidden: 'specs.recovery.rules.lines.hidden',
  host: 'specs.codeSort.codeNoHost',
  gone: 'specs.recovery.rules.lines.gone',
} as const satisfies Record<RuleCodeError, string>

const BOX = 'min-w-0 rounded-sm border border-border bg-foreground/5 px-2 py-1 text-label-sm'

/** True from the first time that the element is in sight, or near it, or that somebody searches the page; at once in a browser that cannot say so. */
function useWasSeen(ref: React.RefObject<HTMLElement>): boolean {
  const [wasSeen, setSeen] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || wasSeen) return
    if (typeof IntersectionObserver === 'undefined') return setSeen(true)
    const seen = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '200px' })
    seen.observe(el)
    return () => seen.disconnect()
  }, [ref, wasSeen])
  return usePageSearch() || wasSeen
}

export type ReadLines = (ruleId: string) => Promise<RuleVerdictCode>

export function RuleLines({ rule, read }: { rule: Pick<RuleVerdictView, 'id' | 'code' | 'commit'>; read: ReadLines }) {
  const { t } = useTranslation()
  const list = useRef<HTMLUListElement>(null)
  const wasSeen = useWasSeen(list)
  const [state, reload] = useLoaded(wasSeen && rule.code.length > 0 ? `${rule.id}:${rule.commit}` : null, () => read(rule.id))
  if (rule.code.length === 0) return null
  return <RuleLinesView rule={rule} listRef={list} lines={state.status === 'ready' ? state.value.places : null} problem={state.status === 'error' ? <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={reload} /> : null} label={t('specs.recovery.rules.code')} />
}

export function RuleLinesView({ rule, listRef, lines, problem, label }: {
  rule: Pick<RuleVerdictView, 'code'>
  listRef?: React.RefObject<HTMLUListElement>
  /** Null while they are read. */
  lines: RuleVerdictCode['places'] | null
  problem: React.ReactNode
  label: string
}) {
  const { t } = useTranslation()
  return (
    <>
      <ul ref={listRef} role="list" className="flex min-w-0 flex-col gap-2 text-label-sm" aria-label={label} data-rule-code-lines={rule.code.length}>
        {rule.code.map((c, i) => {
          const place = `${c.path}, ${c.lineTo > c.lineFrom ? t('specs.sources.code.lines', { from: c.lineFrom, to: c.lineTo }) : t('specs.sources.code.line', { line: c.lineFrom })}`
          const host = c.url === null ? null : codeHost(c.url)
          const shown = lines?.[i]
          return (
            <li key={`${c.repository}:${c.path}:${c.lineFrom}:${c.lineTo}`} className="flex min-w-0 flex-col gap-1">
              <p className="min-w-0 break-all font-mono">
                {c.url === null ? place : (
                  <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" className={SPECS_LINK}>
                    {place}
                    <span className="sr-only"> {host === null ? t('specs.sources.code.openHere') : t('specs.sources.code.openOn', { host })} {t('specs.sources.newTab')}</span>
                  </a>
                )}{' '}
                <span className="text-foreground/70">{c.repository}</span>
              </p>
              {/* as high as the lines will be, so that the buttons below do not move away from under a finger */}
              {lines === null && !problem && i < RULE_VERDICT_LIMITS.codePlaces && <p className={`${BOX} text-foreground/70`} style={{ height: `min(15rem, calc(${Math.min(c.lineTo - c.lineFrom + 1, RULE_VERDICT_LIMITS.codeLines)} * 1lh + 0.5rem + 2px))` }} data-rule-lines="loading">{t('specs.codeSort.codeLoading')}</p>}
              {shown?.error && <p className="text-foreground/70" data-rule-lines={shown.error}>{t(ERROR_KEYS[shown.error])}</p>}
              {shown && shown.text !== null && (
                <pre className={`${BOX} max-h-60 overflow-auto font-mono whitespace-pre-wrap wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`} tabIndex={0} role="group" aria-label={t('specs.sources.code.label', { place })} dir="ltr" data-rule-lines="shown">
                  {withoutSharedIndent(shown.text)[0]}
                </pre>
              )}
              {shown && shown.more > 0 && <p className="text-foreground/70">{t('specs.recovery.rules.lines.more', { count: shown.more, number: formatNumber(shown.more) })}</p>}
            </li>
          )
        })}
      </ul>
      {problem}
    </>
  )
}
