/**
 * The flags of a list (DBR-5): the state of each in every environment, whether customers go through the code behind it, and
 * the rules of feature documents that name it. **Changed by the last import** is what somebody looks at after an import: the
 * flags whose state is another one, each with the rules that it touches.
 */
import { useCallback, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CONFIG_TABLE_LIMITS, FEATURE_FLAG_VIEWS, type FeatureFlag, type FeatureFlags } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { USES_LINK } from '../code-uses/UsesResult'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsProblem } from '../specs-errors'
import { cellWords, NONE_KEYS, pathWords, sinceWords, statesInOrder, stateWords, VIEW_KEYS, type FlagsView } from './flags-model'
import { dayWords, tablesProblem } from './model'

export type ReadFlags = (query: { view: FlagsView; search?: string; offset?: number }) => Promise<FeatureFlags>

interface FlagListProps {
  orgId: string
  projectId: string
  /** The import that is shown, and the view that it opens with. */
  version: number
  first: FlagsView
  readPage: ReadFlags
  featurePath(name: string): string
  /** Somebody imported the list again: these are other flags. */
  onNewer(): void
}

export function FlagList({ orgId, projectId, version, first, readPage, featurePath, onNewer }: FlagListProps) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState('')
  const [{ view, search }, setShown] = useState<{ view: FlagsView; search: string }>({ view: first, search: '' })
  const [counts, setCounts] = useState<FeatureFlags['counts'] | null>(null)
  /** The pages after the first one, of this view and these words. */
  const [more, setMore] = useState<readonly FeatureFlag[]>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const round = useRef(0)
  const count = useRef<HTMLParagraphElement>(null)
  const read = useCallback(async () => {
    const page = await readPage({ view, ...(search ? { search } : {}) })
    if (page.version !== version) onNewer()
    setCounts(page.counts)
    return page
  }, [readPage, view, search, version, onNewer])
  // read again whenever the project changes: a rule may be another one
  const { state, reload } = useQuietRead(read, orgId, projectId)
  const found = state.status === 'ready' ? state.value : null
  const here = new Set(found?.items.map((flag) => flag.name))
  const items = found ? [...found.items, ...more.filter((flag) => !here.has(flag.name))] : []

  function show(next: Partial<{ view: FlagsView; search: string }>) {
    round.current++
    setMore([])
    setProblem(null)
    setBusy(false)
    setShown({ view, search, ...next })
  }
  async function loadMore(total: number) {
    const mine = ++round.current
    setBusy(true)
    setProblem(null)
    try {
      const page = await readPage({ view, ...(search ? { search } : {}), offset: items.length })
      if (mine !== round.current) return
      if (page.version !== version) return onNewer()
      setMore([...more, ...page.items])
      // the button of the last page is gone: the focus goes to the line that counts them
      if (items.length + page.items.length >= total) count.current?.focus()
    } catch (error) {
      if (mine === round.current) setProblem(tablesProblem(error, true))
    } finally {
      if (mine === round.current) setBusy(false)
    }
  }
  const look = (event: FormEvent) => {
    event.preventDefault()
    show({ search: typed.trim() })
  }
  return (
    <section aria-labelledby={`${id}-title`} aria-busy={busy || state.status === 'loading'} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-config-flags={found ? found.total : undefined} data-config-flags-view={view}>
      <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.configTables.flags.listTitle')}</h2>
      <div className="flex min-w-0 flex-wrap gap-1" role="group" aria-label={t('specs.configTables.flags.view.label')}>
        {FEATURE_FLAG_VIEWS.filter((one) => version > 1 || one !== 'changed').map((one) => (
          <button
            key={one}
            type="button"
            aria-pressed={view === one}
            onClick={() => show({ view: one })}
            className={`min-h-9 rounded-lg px-3 py-1.5 text-left text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${view === one ? 'bg-accent-tint text-accent' : 'hover:bg-foreground/5'}`}
            data-config-view={one}
          >
            {t(VIEW_KEYS[one])}{counts && <span className="tabular-nums"> ({formatNumber(counts[one])})</span>}
          </button>
        ))}
      </div>
      <form onSubmit={look} role="search" className="flex min-w-0 max-w-xl flex-wrap items-end gap-2">
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('specs.configTables.flags.search')}</label>
          <input id={`${id}-search`} type="search" value={typed} maxLength={CONFIG_TABLE_LIMITS.searchChars} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(event) => setTyped(event.target.value)} className={SPECS_FIELD} data-config-flag-search="" />
        </div>
        <SecondaryButton type="submit" className="min-h-11">{t('specs.configTables.rowsOf.find')}</SecondaryButton>
      </form>
      {state.status === 'error' && <SpecsProblemNotice problem={tablesProblem(state.error, true)} onRetry={() => void reload(false)} />}
      {found && view === 'changed' && found.changesCut && <Notice tone="info">{t('specs.configTables.flags.changesCut')}</Notice>}
      {found && (
        <p ref={count} role="status" tabIndex={-1} className="text-label-sm text-foreground/70 outline-none" data-config-flags-shown="">
          {found.total === 0 ? t(search ? NONE_KEYS.all : NONE_KEYS[view], { words: search }) : t('specs.configTables.flags.shown', { count: found.total, shown: formatNumber(items.length), total: formatNumber(found.total) })}
        </p>
      )}
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.configTables.loading')} />}
      {items.length > 0 && <Flags items={items} featurePath={featurePath} />}
      <SpecsProblemNotice problem={problem} />
      {found && items.length < found.total && <SecondaryButton className="self-start" disabled={busy} aria-disabled={busy} onClick={() => void loadMore(found.total)} data-config-flags-more="">{t('specs.configTables.rowsOf.more', { rows: formatNumber(Math.min(CONFIG_TABLE_LIMITS.flagsPage, found.total - items.length)) })}</SecondaryButton>}
    </section>
  )
}

export function Flags({ items, featurePath }: { items: readonly FeatureFlag[]; featurePath(name: string): string }) {
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
      {items.map((flag) => <Flag key={flag.name} flag={flag} featurePath={featurePath} />)}
    </ul>
  )
}

function Flag({ flag, featurePath }: { flag: FeatureFlag; featurePath(name: string): string }) {
  const { t } = useTranslation()
  const words = ({ key, values }: { key: string; values?: Record<string, string | number> }) => t(key, values)
  return (
    <li className="flex min-w-0 flex-col gap-2 p-3 text-label-sm" data-config-flag={flag.name} data-config-path={flag.states.length === 0 ? 'gone' : flag.livePath}>
      <div className="min-w-0">
        <h3 className="font-mono font-medium wrap-anywhere"><bdi>{flag.name}</bdi></h3>
        <p>{t(pathWords(flag))}</p>
      </div>
      {flag.changed && flag.changed.length > 0 && (
        <ul className="flex min-w-0 flex-col rounded-md border border-info/50 bg-info-tint px-3 py-2" data-config-flag-changed={flag.changed.length}>
          {flag.changed.map((c) => (
            <li key={c.environment} className="wrap-anywhere">
              {c.was === null
                ? t('specs.configTables.flags.changed.new', { environment: c.environment, now: words(cellWords(c.now ?? '')) })
                : c.now === null
                  ? t('specs.configTables.flags.changed.gone', { environment: c.environment, was: words(cellWords(c.was)) })
                  : t('specs.configTables.flags.changed.other', { environment: c.environment, was: words(cellWords(c.was)), now: words(cellWords(c.now)) })}
            </li>
          ))}
        </ul>
      )}
      {flag.states.length > 0 && (
        <ul className="flex min-w-0 flex-col text-foreground/80" data-config-flag-states={flag.states.length}>
          {statesInOrder(flag.states).map((s) => {
            const since = sinceWords(s)
            return (
              <li key={s.environment} className="wrap-anywhere" data-config-state={s.state} data-config-environment={s.environment}>
                <bdi>{s.environment}</bdi>: <strong className="font-medium text-foreground">{words(stateWords(s))}</strong>
                {since && <>, {words(since)}</>}
                {s.detail && <> (<bdi>{s.detail}</bdi>)</>}
                {s.live && <span className="text-foreground/70"> · {t('specs.configTables.flags.customers')}</span>}
              </li>
            )
          })}
        </ul>
      )}
      {flag.sameSince && <p className="text-foreground/70" data-config-same={flag.sameSince}>{t('specs.configTables.flags.sameSince', { day: dayWords(flag.sameSince) })}</p>}
      {flag.rulesTotal === 0 ? (
        <p className="text-foreground/70" data-config-flag-rules="0">{t('specs.configTables.flags.noRule')}</p>
      ) : (
        <div className="min-w-0" data-config-flag-rules={flag.rulesTotal}>
          <p className="text-foreground/70">{t('specs.configTables.flags.rules', { count: flag.rulesTotal, rules: formatNumber(flag.rulesTotal) })}</p>
          <ul className="flex min-w-0 list-disc flex-col gap-1 pl-5">
            {flag.rules.map((rule, at) => (
              <li key={`${rule.document.id}/${at}`} className="wrap-anywhere" data-config-rule={rule.ref ?? ''} data-config-rule-live={rule.live}>
                {!rule.live && <strong className="font-medium">{t('specs.configTables.flags.notLive')} </strong>}
                {rule.text}{' '}
                <ShellLink href={featurePath(rule.document.name)} className={USES_LINK}>{rule.ref ? t('specs.configTables.flags.ruleOf', { rule: rule.ref, document: rule.document.title }) : rule.document.title}</ShellLink>
              </li>
            ))}
          </ul>
          {flag.rulesTotal > flag.rules.length && <p className="text-foreground/70">{t('specs.configTables.flags.moreRules', { count: flag.rulesTotal - flag.rules.length, rules: formatNumber(flag.rulesTotal - flag.rules.length) })}</p>}
        </div>
      )}
    </li>
  )
}
