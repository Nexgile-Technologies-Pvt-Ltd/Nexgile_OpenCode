/** Small pieces of the parity page (RPL-1.2): states, the names and words of both sides, what the agent said, the numbers. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ParityCompared, ParityCounts, ParityEntity, ParityItem, ParityProposal, ParityShow } from '@nexgile/platform-client'
import { Bot, Check, CircleDashed, FlaskConical, PencilLine, Plus, X } from 'lucide-react'
import { formatList, formatNumber } from '../../format'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { featurePath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { GONE_KEYS, markNumbers, NOTE_KEYS, NUMBER_KEYS, parityProblem, RESULT_KEYS, STATE_KEYS, type ParityProblem } from './model'

const BADGE = 'inline-flex w-fit shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-label-sm'
const STATE_LOOK = {
  open: { icon: CircleDashed, look: 'border border-border text-foreground/80' },
  kept: { icon: Check, look: 'bg-accent-tint text-accent' },
  changed: { icon: PencilLine, look: 'bg-foreground/[0.06]' },
  dropped: { icon: X, look: 'bg-foreground/[0.06] line-through decoration-foreground/50' },
  added: { icon: Plus, look: 'border border-dashed border-border text-foreground/80' },
} as const

/** Where an item stands, by its word and its sign, never by colour alone; "Waits for a second person" and "Proved" beside it. */
export function StateBadge({ item }: { item: Pick<ParityItem, 'state' | 'waiting' | 'proved' | 'lookAgain' | 'withFeature'> }) {
  const { t } = useTranslation()
  const { icon: Icon, look } = STATE_LOOK[item.state]
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1" data-parity-state={item.state}>
      <span className={`${BADGE} ${look}`}><Icon aria-hidden="true" className="size-3.5 shrink-0" />{t(STATE_KEYS[item.state])}</span>
      {item.waiting && <span className={`${BADGE} border border-info/50 bg-info-tint`} data-parity-waiting="">{t('specs.parity.waiting')}</span>}
      {item.lookAgain && <span className={`${BADGE} border border-info/50 bg-info-tint`} data-parity-look-again="">{t('specs.parity.show.lookAgain')}</span>}
      {item.proved && <span className={`${BADGE} border border-border`} data-parity-proved=""><FlaskConical aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.parity.show.proved')}</span>}
      {item.withFeature && <span className="text-label-sm text-foreground/70">{t('specs.parity.withFeature')}</span>}
    </span>
  )
}

/** A feature by its name, as a link where the person can open it, and marked when it is no longer there. */
export function FeatureName({ entity, orgSlug, projectKey, documents, strong = false }: { entity: ParityEntity; orgSlug: string; projectKey: string | null; documents?: ReadonlyMap<string, string>; strong?: boolean }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const name = entity.featureId && entity.gone === null ? documents?.get(entity.featureId) : undefined
  const look = `min-w-0 wrap-anywhere ${strong ? 'font-medium' : ''}`
  return (
    <span className="min-w-0">
      {name && projectKey ? <ShellLink href={featurePath(orgSlug, projectKey, name)} className={`${look} underline-offset-2 hover:underline`}><span {...nameProps(entity.name, 200)} /></ShellLink> : <span className={look} {...nameProps(entity.name, 200)} />}
      {entity.gone && <span className="text-label-sm text-foreground/70"> ({t(GONE_KEYS[entity.gone.why], { time: dateTime(entity.gone.at) })})</span>}
    </span>
  )
}

/** A rule's words with its id; the numbers in `marked` stand out, and are named for people who cannot see that. */
export function RuleWords({ entity, marked = [] }: { entity: Pick<ParityEntity, 'ref' | 'text' | 'gone'>; marked?: readonly string[] }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  return (
    <span className="min-w-0 wrap-anywhere">
      {entity.ref && <span className="font-mono text-foreground/70">{entity.ref} </span>}
      {entity.text === null ? <span className="text-foreground/70">{t('specs.parity.hiddenText')}</span> : markNumbers(entity.text, marked).map((p, n) => (p.marked ? <mark key={n} className="rounded-sm bg-accent/20 px-0.5 font-semibold text-foreground">{p.text}</mark> : <span key={n}>{p.text}</span>))}
      {entity.gone && <span className="text-foreground/70"> ({t(GONE_KEYS[entity.gone.why], { time: dateTime(entity.gone.at) })})</span>}
    </span>
  )
}

/** What the agent proposed for a feature, in one line: for whom, with what, and how the rules compare. */
export function ProposalLine({ proposal, names = true }: { proposal: ParityProposal; names?: boolean }) {
  const { t } = useTranslation()
  const { rules } = proposal
  const parts = [
    ...(rules.same > 0 ? [t('specs.parity.rules.same', { count: rules.same })] : []),
    ...(rules.different > 0 ? [t('specs.parity.rules.different', { count: rules.different })] : []),
    ...(rules.onlyOld > 0 ? [t('specs.parity.rules.onlyOld', { count: rules.onlyOld })] : []),
    ...(rules.onlyNew > 0 ? [t('specs.parity.rules.onlyNew', { count: rules.onlyNew })] : []),
  ]
  const found = proposal.with.length > 0
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-label-sm" data-parity-proposal={found ? 'partner' : 'none'}>
      <Bot aria-hidden="true" className="size-3.5 shrink-0 self-center" />
      <span className="min-w-0 wrap-anywhere">
        {found ? (names ? t('specs.parity.proposal.with', { names: formatList(proposal.with.map((w) => w.name)) }) : t('specs.parity.proposal.found')) : t('specs.parity.proposal.none')}
        {found && parts.length > 0 && <span className="text-foreground/70"> · {parts.join(' · ')}</span>}
        {proposal.outOfDate && <span className="text-foreground/70"> · {t('specs.parity.proposal.outOfDate')}</span>}
      </span>
    </span>
  )
}

export function ComparedLine({ compared }: { compared: ParityCompared }) {
  const { t } = useTranslation()
  return (
    <span className="text-label-sm text-foreground/80" data-parity-result={compared.result}>
      <span className="font-medium">{t(RESULT_KEYS[compared.result])}</span>
      {compared.note && <span className="wrap-anywhere">: {compared.note}</span>}
      {compared.outOfDate && <span> · {t('specs.parity.proposal.outOfDate')}</span>}
    </span>
  )
}

/** "60 features: 41 kept, 9 changed, 4 dropped, 6 open; 33 proved", and below it what waits for somebody. */
export function Numbers({ level, counts, onShow }: { level: 'feature' | 'rule'; counts: ParityCounts; onShow(level: 'feature' | 'rule', show: ParityShow): void }) {
  const { t } = useTranslation()
  const notes = NOTE_KEYS.filter(([part]) => counts[part] > 0)
  return (
    <div className="flex min-w-0 flex-col gap-1" data-parity-numbers={level} data-total={counts.total} data-kept={counts.kept} data-changed={counts.changed} data-dropped={counts.dropped} data-open={counts.open} data-proved={counts.proved}>
      <p className={level === 'feature' ? 'text-label-lg font-semibold' : 'text-label-sm'}>
        {t(level === 'feature' ? 'specs.parity.numbers.features' : 'specs.parity.numbers.rules', {
          count: counts.total,
          formatted: formatNumber(counts.total),
          parts: NUMBER_KEYS.map(([part, key]) => t(key, { count: counts[part], formatted: formatNumber(counts[part]) })).join(', '),
          proved: t('specs.parity.numbers.proved', { count: counts.proved, formatted: formatNumber(counts.proved) }),
        })}
      </p>
      {notes.length > 0 && (
        <ul className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-label-sm" aria-label={t(level === 'feature' ? 'specs.parity.numbers.featureNotes' : 'specs.parity.numbers.ruleNotes')}>
          {notes.map(([part, show, key]) => (
            <li key={part}>
              <button type="button" className="rounded text-left text-foreground/80 underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => onShow(level, show)} data-parity-note={part}>
                {t(key, { count: counts[part], formatted: formatNumber(counts[part]) })}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** One request at a time, its problem kept for the dialog or the page; nothing is set once that is closed. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ParityProblem | null>(null)
  const running = useRef(false)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  async function run(action: () => Promise<void>): Promise<ParityProblem | null> {
    if (running.current) return null
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await action()
      return null
    } catch (error) {
      const found = parityProblem(error)
      if (open.current) setProblem(found)
      return found
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }
  return { busy, problem, run, clear: () => setProblem(null) }
}

export function Field({ id, label, hint, fault, children }: { id: string; label: ReactNode; hint?: ReactNode; fault?: string | null; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>}
      {children}
      {fault && <p id={`${id}-fault`} className="text-label-sm text-destructive">{fault}</p>}
    </div>
  )
}
/** `aria-describedby` of a field with a hint, a fault, or both. */
/** What has to be said when a second person is needed and nobody else is there. */
export const ALONE = 'max-w-3xl rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm'

export const describedBy = (id: string, hint: boolean, fault: boolean) => [...(hint ? [`${id}-hint`] : []), ...(fault ? [`${id}-fault`] : [])].join(' ') || undefined
