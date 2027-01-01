/** RPO-16: the pairs that a look found, those that somebody refused, and a pair that a person names themselves. */
import { useEffect, useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { ComparisonAnswer, ComparisonCandidate, ComparisonCandidates, ComparedFeature, RefusedPair } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDate, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { comparisonPath } from '../paths'
import { featureLabels, likelihoodWords, REASON_WORDS } from './model'
import { BADGE, FeatureOf, LINK, once, usePress, useRead } from './parts'

type Pair = readonly [ComparedFeature, ComparedFeature]
type Answer = (pair: Pair, answer: ComparisonAnswer) => void
const keyOf = ([a, b]: Pair) => `${a.id}:${b.id}`

/** When and by whom somebody looked, and what the look goes by. */
export function LookWords({ value, busy, onLook }: { value: ComparisonCandidates; busy: boolean; onLook(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { look, mayChange } = value
  const isLooking = look?.state === 'looking'
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const date = look ? formatDate(look.at, { locale }) : ''
  return (
    <div className="flex min-w-0 flex-col gap-3" data-compare-look={look?.state ?? 'none'}>
      <div className="flex min-w-0 flex-col gap-1 text-label-sm" role="status">
        {!look && <p>{t('specs.compareSystems.look.none')}{!mayChange && value.enabled && ` ${t('specs.compareSystems.look.reader')}`}</p>}
        {isLooking && <p>{t('specs.compareSystems.look.looking')}</p>}
        {look?.state === 'failed' && <p className="text-destructive">{t('specs.compareSystems.look.failed')}</p>}
        {look?.state === 'done' && <p className="text-foreground/70">{look.byName ? t('specs.compareSystems.look.doneBy', { ...n(look.features), date, name: look.byName }) : t('specs.compareSystems.look.doneOn', { ...n(look.features), date })}</p>}
        {look?.state === 'done' && !look.isByMeaning && look.features > 0 && <p data-compare-by-words="">{t('specs.compareSystems.look.byWords')}</p>}
        {look?.state === 'done' && look.isByMeaning && look.read < look.features && <p data-compare-partly="">{t('specs.compareSystems.look.partly', { ...n(look.features), read: formatNumber(look.read, { locale }) })}</p>}
      </div>
      {mayChange && !isLooking && (look ? <SecondaryButton className="w-fit" disabled={busy} onClick={onLook} data-compare-look-button="">{t('specs.compareSystems.look.again')}</SecondaryButton> : <PrimaryButton className="w-fit" disabled={busy} onClick={onLook} data-compare-look-button="">{t('specs.compareSystems.look.button')}</PrimaryButton>)}
    </div>
  )
}

export function PairRows({ orgSlug, value, busy, onAnswer }: { orgSlug: string; value: ComparisonCandidates; busy: boolean; onAnswer: Answer }) {
  const { t } = useTranslation()
  const projects = new Map(value.projects.map((p) => [p.id, p]))
  if (value.pairs.length === 0) return <p className="text-label-sm" data-compare-no-pairs="">{t(value.mayChange ? 'specs.compareSystems.pairs.none' : 'specs.compareSystems.pairs.noneReader')}</p>
  const row = ({ features, score, why, shared }: ComparisonCandidate) => {
    const [a, b] = features
    const named = { first: a.title, second: b.title }
    return (
      <li key={keyOf(features)} className="flex min-w-0 flex-col gap-2 p-4 text-label-sm" data-compare-pair={`${a.title}|${b.title}`}>
        <div className="flex min-w-0 flex-col gap-1 text-label">
          {features.map((f) => <FeatureOf key={f.id} orgSlug={orgSlug} project={projects.get(f.projectId)!} feature={f} />)}
        </div>
        <p className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="font-medium">{t(likelihoodWords(score))}</span>
          {why.map((w) => <span key={w} className={BADGE}>{t(REASON_WORDS[w])}</span>)}
        </p>
        {shared.length > 0 && <p className="text-foreground/70 wrap-anywhere">{t('specs.compareSystems.pairs.shared', { names: shared.join(', ') })}</p>}
        {value.mayChange && (
          <div className="flex min-w-0 flex-wrap gap-2">
            <SecondaryButton disabled={busy} onClick={once(() => onAnswer(features, 'same'))} aria-label={t('specs.compareSystems.pairs.sameOf', named)} data-compare-same="">{t('specs.compareSystems.pairs.same')}</SecondaryButton>
            <SecondaryButton disabled={busy} onClick={once(() => onAnswer(features, 'different'))} aria-label={t('specs.compareSystems.pairs.differentOf', named)} data-compare-not-same="">{t('specs.compareSystems.pairs.different')}</SecondaryButton>
          </div>
        )}
      </li>
    )
  }
  return <ul role="list" aria-label={t('specs.compareSystems.pairs.label')} className={`${SPECS_PANEL} divide-y divide-border`} data-compare-pairs={value.pairs.length}>{value.pairs.map(row)}</ul>
}

export function RefusedRows({ orgSlug, value, busy, onAnswer }: { orgSlug: string; value: ComparisonCandidates; busy: boolean; onAnswer: Answer }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const projects = new Map(value.projects.map((p) => [p.id, p]))
  if (value.refused.length === 0) return null
  const row = ({ features, byName, at }: RefusedPair) => {
    const [a, b] = features
    const date = formatDate(at, { locale })
    return (
      <li key={keyOf(features)} className="flex min-w-0 flex-col gap-1.5 p-4 text-label-sm" data-compare-refused={`${a.title}|${b.title}`}>
        {features.map((f) => <FeatureOf key={f.id} orgSlug={orgSlug} project={projects.get(f.projectId)!} feature={f} />)}
        <p className="text-foreground/70 wrap-anywhere">{byName ? t('specs.compareSystems.refused.by', { name: byName, date }) : t('specs.compareSystems.refused.on', { date })}</p>
        {value.mayChange && <SecondaryButton className="w-fit" disabled={busy} onClick={once(() => onAnswer(features, 'open'))} aria-label={t('specs.compareSystems.refused.backOf', { first: a.title, second: b.title })} data-compare-back="">{t('specs.compareSystems.refused.back')}</SecondaryButton>}
      </li>
    )
  }
  return (
    <details className="min-w-0" data-compare-refusals={value.refused.length}>
      <summary className="w-fit cursor-pointer rounded-sm text-label font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.compareSystems.refused.heading')} <span className="font-normal text-foreground/70">({formatNumber(value.refused.length, { locale })})</span></summary>
      <ul role="list" className={`${SPECS_PANEL} mt-2 divide-y divide-border`}>{value.refused.map(row)}</ul>
    </details>
  )
}

interface OwnFeatures {
  project: ComparisonCandidates['projects'][number]
  features: ReadonlyArray<{ id: string; label: string }>
}

/** Two features that a person chooses: the same capability may have another name, and texts that no look finds alike. */
export function OwnPair({ systems, busy, onAnswer }: { systems: readonly OwnFeatures[]; busy: boolean; onAnswer: Answer }) {
  const { t } = useTranslation()
  const id = useId()
  const [first, setFirst] = useState('')
  const [second, setSecond] = useState('')
  const [isTouched, setTouched] = useState(false)
  const all = systems.flatMap((s) => s.features.map((f) => ({ id: f.id, projectId: s.project.id, title: f.label, name: null })))
  const [a, b] = [all.find((f) => f.id === first), all.find((f) => f.id === second)]
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!a || !b) {
      setTouched(true)
      return document.getElementById(`${id}-${a ? 'second' : 'first'}`)?.focus()
    }
    if (busy) return
    onAnswer([a, b], 'same')
    setFirst('')
    setSecond('')
    setTouched(false)
  }
  const field = (which: 'first' | 'second', value: string, of: readonly OwnFeatures[], change: (id: string) => void) => {
    const isMissing = isTouched && value === ''
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-${which}`} className="text-label-sm font-medium">{t(which === 'first' ? 'specs.compareSystems.own.first' : 'specs.compareSystems.own.second')}</label>
        <select id={`${id}-${which}`} className={SPECS_FIELD} value={value} disabled={busy} onChange={(event) => change(event.target.value)} aria-invalid={isMissing || undefined} aria-describedby={isMissing ? `${id}-${which}-fault` : undefined} data-compare-own={which}>
          <option value="">{t('specs.compareSystems.own.none')}</option>
          {of.map((s) => <optgroup key={s.project.id} label={s.project.name}>{s.features.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</optgroup>)}
        </select>
        {isMissing && <p id={`${id}-${which}-fault`} className="text-label-sm text-destructive">{t('specs.compareSystems.own.missing')}</p>}
      </div>
    )
  }
  if (systems.filter((s) => s.features.length > 0).length < 2) return <p className="text-label-sm text-foreground/70">{t('specs.compareSystems.own.noFeatures')}</p>
  return (
    <form noValidate onSubmit={submit} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} data-compare-own-pair="">
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {field('first', first, systems, (value) => {
          setFirst(value)
          // two of one system are never a pair
          if (b && b.projectId === all.find((f) => f.id === value)?.projectId) setSecond('')
        })}
        {field('second', second, systems.filter((s) => s.project.id !== a?.projectId), setSecond)}
      </div>
      <SecondaryButton type="submit" className="w-fit" disabled={busy} data-compare-own-save="">{t('specs.compareSystems.own.button')}</SecondaryButton>
    </form>
  )
}

export interface CandidatesProps {
  orgId: string
  orgSlug: string
  client: SpecsClient
  value: ComparisonCandidates
  onChange(value: ComparisonCandidates): void
  onAgain(): void
  /** A pair was answered: the comparisons may be others now. */
  onAnswered(): void
}

export function Candidates({ orgId, orgSlug, client, value, onChange, onAgain, onAnswered }: CandidatesProps) {
  const { t } = useTranslation()
  const { busy, problem, press } = usePress(onAgain)
  const [said, setSaid] = useState<{ words: string; comparisonId: string | null } | null>(null)
  const ids = value.projects.map((p) => p.id)
  const own = useRead<OwnFeatures[] | null>(`features:${value.mayChange}:${ids.join()}`, async () =>
    value.mayChange ? Promise.all(value.projects.map(async (project) => ({ project, features: featureLabels((await client.call('specs.features.tree', { params: { orgId, projectId: project.id } })).items) }))) : null,
  )
  // the button that was pressed goes with its pair: the focus goes to the heading above the pairs
  useEffect(() => {
    if (said && isFocusLost()) document.getElementById('compare-pairs')?.focus()
  }, [value, said])

  const look = () =>
    void press(async () => {
      setSaid(null)
      onChange(await client.call('specs.comparisons.look', { params: { orgId }, body: { projects: ids } }))
    })
  const answer: Answer = (pair, answer) =>
    void press(async () => {
      setSaid(null)
      const { comparisonId } = await client.call('specs.comparisons.answer', { params: { orgId }, body: { features: [pair[0].id, pair[1].id], answer } })
      const named = { first: pair[0].title, second: pair[1].title }
      setSaid({ words: answer === 'same' ? t('specs.compareSystems.pairs.saidSame', named) : answer === 'different' ? t('specs.compareSystems.pairs.saidDifferent', named) : t('specs.compareSystems.pairs.saidOpen', named), comparisonId })
      onAgain()
      onAnswered()
    })

  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby="compare-pairs">
      <h2 id="compare-pairs" tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">{t('specs.compareSystems.look.heading')}</h2>
      <LookWords value={value} busy={busy} onLook={look} />
      {problem && <SpecsProblemNotice problem={problem} />}
      <p role="status" data-press-result="" className="rounded-md bg-accent/10 px-3 py-2 text-label-sm wrap-anywhere empty:hidden" data-compare-said="">
        {said && <>{said.words}{said.comparisonId && <> <ShellLink href={comparisonPath(orgSlug, said.comparisonId)} className={LINK} data-compare-open="">{t('specs.compareSystems.pairs.open')}</ShellLink></>}</>}
      </p>
      {(value.look?.state === 'done' || value.pairs.length > 0) && <PairRows orgSlug={orgSlug} value={value} busy={busy} onAnswer={answer} />}
      <RefusedRows orgSlug={orgSlug} value={value} busy={busy} onAnswer={answer} />
      {value.mayChange && (
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-label font-semibold">{t('specs.compareSystems.own.heading')}</h3>
          <p className="text-label-sm text-foreground/70">{t('specs.compareSystems.own.text')}</p>
          {own.value ? <OwnPair systems={own.value} busy={busy} onAnswer={answer} /> : own.problem ? <SpecsProblemNotice problem={own.problem} onRetry={() => void own.load()} /> : <SkeletonRows rows={1} label={t('specs.compareSystems.own.reading')} />}
        </div>
      )}
    </section>
  )
}
