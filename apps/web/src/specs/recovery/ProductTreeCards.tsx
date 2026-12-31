/**
 * WHL-2: what stands beside the tree of the product: what was read and what the run does one after another on its left, what it will be, how
 * strong the model shall be and where the sources differ on its right.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { BookOpen, Circle, CircleCheck, CircleHelp, CodeXml, FileText, LoaderCircle, MessageSquare, Mic, NotebookText, Plus, SquareCheckBig, Text, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { RecoveryTree, RecoveryTreeRead } from '@nexgile/platform-client'
import type { ProductTreeEstimate } from '@nexgile/spec-model/product-tree'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { WithoutPrice } from '../agent/without-price'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { mayChooseModel, type PriceByWord } from '../model-words/model-words'
import type { ModelWordsHere } from '../model-words/use-model-words'
import { Field } from '../parity/parts'
import { AmountInput } from './dialogs'
import { TheRest } from './parts'
import { costRange, money, readInOrder, readWords, roughly, sourceTitle, timeRoughly, todoKey, todoOf, type FoundDifference, type ModelChoice, type TreePlan } from './product-tree'
import { wordHint } from './work-model'
import { WeakerTick, WorkWord } from './WorkModel'

export const TREE_CARD = `${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`
/** What many sources or differences show of themselves before somebody asks for all of them. */
const SHOWN = 8

export function Card({ title, children, className = '', ...data }: { title: ReactNode; children: ReactNode; className?: string; [data: `data-${string}`]: string | number | undefined }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${TREE_CARD} ${className}`} {...data}>
      <h3 id={id} className="text-label-lg font-semibold">{title}</h3>
      {children}
    </section>
  )
}

/** The name of a source with how many files it has. The guides of a repository have its id, beside the row of its code. */
export const sourceName = (r: RecoveryTreeRead, t: TFunction): string => {
  if (r.kind === 'description' || r.kind === 'answers') return sourceTitle({ kind: r.kind, title: r.name }, t)
  if (r.kind === 'page') return t('specs.recovery.tree.read.page', { name: r.name })
  const said = { name: r.name, count: r.files, number: formatNumber(r.files) }
  if (r.kind === 'documents' && r.id !== null) return t('specs.recovery.tree.read.guides', said)
  if (r.kind === 'tickets') return r.files > 0 ? t('specs.recovery.tree.read.withTickets', said) : r.name
  return r.files > (r.kind === 'repository' ? 0 : 1) ? t('specs.recovery.tree.read.withFiles', said) : r.name
}

export const sourceIcon = ({ kind, amount }: RecoveryTreeRead): LucideIcon => (amount?.unit === 'minutes' ? Mic : { repository: CodeXml, documents: BookOpen, knowledge: FileText, tickets: SquareCheckBig, page: NotebookText, description: Text, answers: MessageSquare }[kind])

/** Each source, with how much of it is read; `isBefore`: nobody read it yet, so only what will not be read has a word. */
export function SourceRows({ read, isNew = false, isBefore = false }: { read: readonly RecoveryTreeRead[]; isNew?: boolean; isBefore?: boolean }) {
  const { t } = useTranslation()
  const line = (r: RecoveryTreeRead, i: number) => {
    const Icon = sourceIcon(r)
    const { much, why } = readWords(r, t, isNew)
    return (
      <li key={i} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5" data-tree-read={r.kind}>
        <Icon aria-hidden="true" className="size-4 shrink-0 text-secondary" />
        <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{sourceName(r, t)}</span>
        {!(isBefore && r.read >= r.files && !r.amount && !r.date) && <span className="shrink-0 text-secondary">{much}</span>}
        {why && <span className="w-full ps-6 text-info" data-tree-read-why={r.why ?? undefined}>{why}</span>}
      </li>
    )
  }
  return (
    <>
      <ul className="flex min-w-0 flex-col divide-y divide-border text-label-sm">{read.slice(0, SHOWN).map(line)}</ul>
      {read.length > SHOWN && (
        <TheRest words={t('specs.recovery.tree.read.more', { count: read.length - SHOWN, number: formatNumber(read.length - SHOWN) })}>
          <ul className="flex min-w-0 flex-col divide-y divide-border">{read.slice(SHOWN).map((r, i) => line(r, SHOWN + i))}</ul>
        </TheRest>
      )}
    </>
  )
}

export function WhatWasRead({ read, closed, addHref, isNew = false }: { read: readonly RecoveryTreeRead[]; isNew?: boolean; /** Documents that the person may not open. */ closed: number; /** Null for who may add nothing. */ addHref: string | null }) {
  const { t } = useTranslation()
  return (
    <Card title={t('specs.recovery.tree.read.title')} data-tree-card="read">
      <SourceRows read={readInOrder(read)} isNew={isNew} />
      {closed > 0 && <p className="text-label-sm text-secondary" data-tree-read-closed={closed}>{t('specs.recovery.tree.read.closed', { count: closed, number: formatNumber(closed) })}</p>}
      {addHref && <ShellLink href={addHref} className="inline-flex min-h-9 w-fit items-center gap-1.5 rounded-md border border-border px-3 text-label-sm font-medium hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none pointer-coarse:min-h-11" data-tree-add-source=""><Plus aria-hidden="true" className="size-4" />{t('specs.recovery.tree.read.add')}</ShellLink>}
    </Card>
  )
}

/** `isMine`: the person who reads can approve the tree. `product`: the product has no code (`newOf`). */
export function ToDo({ isMine, product }: { isMine: boolean; product?: { pages: number } | undefined }) {
  const { t } = useTranslation()
  return (
    <Card title={t('specs.recovery.tree.todo.title')} data-tree-card="todo">
      <ol className="flex min-w-0 flex-col gap-1.5 text-label-sm">
        {todoOf(product).map(({ step, state }) => (
          <li key={step} className="flex min-w-0 items-start gap-2" data-tree-todo={step} data-tree-todo-state={state}>
            {state === 'done' ? <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" /> : state === 'now' ? <LoaderCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" /> : <Circle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />}
            <span className={`min-w-0 flex-1 wrap-anywhere ${state === 'now' ? 'font-semibold' : 'text-secondary'}`}>{t(todoKey(step, product !== undefined))}<span className="sr-only"> {t(state === 'done' ? 'specs.recovery.tree.todo.isDone' : state === 'now' ? 'specs.recovery.tree.todo.isNow' : 'specs.recovery.tree.todo.isOpen')}</span></span>
            {state === 'now' && isMine && <span className="shrink-0 text-secondary">{t('specs.recovery.tree.todo.you')}</span>}
          </li>
        ))}
      </ol>
    </Card>
  )
}

/** The numbers in one sentence: for a narrow page, where the card stands far below the button, and for a screen reader at the button. */
export function useWillWords() {
  const { t } = useTranslation()
  return (e: ProductTreeEstimate, hasPrice: boolean): string => {
    const time = timeRoughly(e.minutes)
    const values = { count: e.pages, pages: formatNumber(e.pages), requirements: formatNumber(roughly(e.requirements)), time: t(time.key, time.values), ...costRange(e) }
    return t(hasPrice ? 'specs.recovery.tree.will.inWords' : 'specs.recovery.tree.will.inWordsNoPrice', values)
  }
}

export interface WhatItWillBeProps {
  tree: Pick<RecoveryTree, 'rates' | 'spentUsd' | 'isNew' | 'designPages'>
  plan: TreePlan
  /** Something several features share gets a page of design, and the map comes, only with the whole. */
  isWhole: boolean
  /** The most it may cost, as it is now; null: nobody said it, or what is typed is no amount. */
  budget: number | null
  isUnpriced: boolean
  /** Features that have a page of the project already. */
  kept: number
  /** Nothing else is to write than so many pages of the system's design; null: features are. */
  designsOnly: number | null
  /** #2420: files and tickets that are new since the pages were written, where every feature has one: they are laid beside these. */
  compares: number
  /** The field for the most it may cost; null for who may not say it. */
  amount: { id: string; typed: string; fault: string | null; onType(typed: string): void } | null
  /** The budget is not enough: what can be done about it. */
  onChooseWithin: (() => void) | null
  onRaise: { to: number; press(): void } | null
  children?: ReactNode
}

export function WhatItWillBe({ tree, plan, isWhole, budget, isUnpriced, kept, designsOnly, compares, amount, onChooseWithin, onRaise, children }: WhatItWillBeProps) {
  const { t } = useTranslation()
  const { estimate: e, within } = plan
  const time = timeRoughly(e.minutes)
  const about = (n: number) => t('specs.recovery.tree.will.about', { number: formatNumber(roughly(n)) })
  const { low, high } = costRange(e)
  const cost = budget === null ? t('specs.recovery.tree.will.range', { low, high }) : t('specs.recovery.tree.will.rangeOf', { low, high, budget: money(budget) })
  const all: Array<[string, string, string]> = [
    ...(e.product > 0 ? [['product', t('specs.recovery.tree.new.will.product'), formatNumber(e.product)] as [string, string, string]] : []),
    ['pages', t('specs.recovery.tree.will.pages'), formatNumber(e.pages)],
    ['requirements', t('specs.recovery.tree.will.requirements'), about(e.requirements)],
    ['criteria', t('specs.recovery.tree.will.criteria'), about(e.criteria)],
    // the map is drawn from code
    ['designs', t('specs.recovery.tree.will.designs'), isWhole && !tree.isNew && tree.designPages !== 0 && e.designs > 0 ? t('specs.recovery.tree.will.withMap', { number: formatNumber(e.designs) }) : formatNumber(e.designs)],
    ['time', t('specs.recovery.tree.will.time'), t(time.key, time.values)],
    ...(isUnpriced ? [] : [['cost', t('specs.recovery.tree.will.cost'), cost] as [string, string, string]]),
  ]
  const only: Array<[string, string, string]> = [
    ...((designsOnly ?? 0) > 0 ? [['designs', t('specs.recovery.tree.will.designs'), formatNumber(designsOnly!)] as [string, string, string]] : []),
    ...(compares > 0 ? [['compares', t('specs.recovery.tree.will.compares'), formatNumber(compares)] as [string, string, string]] : []),
  ]
  const rows = designsOnly === null ? all : only
  return (
    <Card title={t(isWhole ? 'specs.recovery.tree.will.title' : 'specs.recovery.tree.will.titlePart')} data-tree-card="will">
      {rows.length > 0 && <dl className="flex min-w-0 flex-col divide-y divide-border text-label-sm" aria-live="polite">
        {rows.map(([name, label, value]) => (
          <div key={name} className="flex min-w-0 flex-wrap justify-between gap-x-3 py-1.5">
            <dt className="text-secondary">{label}</dt>
            <dd className="font-semibold tabular-nums" data-tree-will={name}>{value}</dd>
          </div>
        ))}
      </dl>}
      {kept > 0 && <p className="text-label-sm" data-tree-kept={kept}>{t('specs.recovery.tree.built.kept', { count: kept, number: formatNumber(kept) })}</p>}
      {isUnpriced && rows.length > 0 && <p className="text-label-sm" data-tree-no-price=""><WithoutPrice of={amount ? 'amount' : 'run'} /></p>}
      {!isUnpriced && designsOnly === null && <p className="text-label-sm text-secondary" data-tree-basis={tree.rates.basis}>{t(tree.rates.basis === 'measured' ? 'specs.recovery.tree.will.measured' : 'specs.recovery.tree.will.assumed')}</p>}
      {designsOnly === null && e.pages > 0 && <p className="text-label-sm text-secondary" data-tree-proposed="">{t('specs.recovery.tree.will.proposed')}</p>}
      {tree.spentUsd > 0 && <p className="text-label-sm text-secondary" data-tree-spent={tree.spentUsd}>{t('specs.recovery.tree.will.spent', { spent: money(tree.spentUsd) })}</p>}
      {amount && (
        <Field id={amount.id} label={t('specs.recovery.tree.will.most')} hint={t('specs.recovery.tree.will.mostHint')} fault={amount.fault}>
          <AmountInput id={amount.id} value={amount.typed} busy={false} fault={amount.fault} hint onChange={amount.onType} />
        </Field>
      )}
      {within && !isUnpriced && (
        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" role="status" data-tree-too-little={within.length}>
          <p className="wrap-anywhere">{within.length === 0 ? t('specs.recovery.tree.will.enoughForNothing') : within.length > SHOWN ? t('specs.recovery.tree.will.enoughForMore', { names: within.slice(0, SHOWN).map((f) => f.name).join(', '), more: formatNumber(within.length - SHOWN) }) : t('specs.recovery.tree.will.enoughFor', { names: formatList(within.map((f) => f.name)) })}</p>
          <div className="flex min-w-0 flex-wrap gap-2 empty:hidden">
            {onChooseWithin && within.length > 0 && <SecondaryButton onClick={onChooseWithin} data-tree-choose-within="">{t('specs.recovery.tree.will.chooseThese', { count: within.length })}</SecondaryButton>}
            {onRaise && <SecondaryButton onClick={onRaise.press} data-tree-raise={onRaise.to}>{t('specs.recovery.tree.will.raise', { budget: money(onRaise.to) })}</SecondaryButton>}
          </div>
        </div>
      )}
      {children}
    </Card>
  )
}

export function HowItWorks({ helpers, words, prices, model, onModel, weaker = false, onWeaker = null }: { /** Null: nothing is written, so no helpers share the work. */ helpers: number | null; words: ModelWordsHere | null; /** What the run costs by each word. */ prices?: PriceByWord | null; model: ModelChoice; /** Null for who cannot approve. */ onModel: ((word: ModelChoice) => void) | null; /** TIM-3: a weaker model may go on while the one for a step is away. */ weaker?: boolean; onWeaker?: ((weaker: boolean) => void) | null }) {
  const { t } = useTranslation()
  const isChoice = mayChooseModel(words)
  const many = helpers === null ? null : t('specs.recovery.tree.how.helpers', { count: helpers, number: formatNumber(helpers) })
  if (!isChoice && many === null) return null
  return (
    <Card title={t('specs.recovery.tree.how.title')} data-tree-card="how">
      {isChoice
        ? <WorkWord words={words} value={model} prices={prices} hint={[t(wordHint(model)), many].filter(Boolean).join(' ')} onChange={onModel} />
        : <p className="text-label-sm text-secondary">{many}</p>}
      {isChoice && onWeaker && <WeakerTick value={weaker} onChange={onWeaker} />}
    </Card>
  )
}

/** WHL-7: what the pages would need and no source says. */
export function WhatNobodyWrote({ needs }: { needs: readonly string[] }) {
  const { t } = useTranslation()
  if (needs.length === 0) return null
  return (
    <Card title={<span className="flex min-w-0 items-start gap-2"><CircleHelp aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />{t('specs.recovery.tree.new.needs.title')}</span>} data-tree-card="needs" data-tree-needs={needs.length}>
      <ul className="flex min-w-0 list-disc flex-col gap-1 ps-5 text-label-sm">{needs.map((need, i) => <li key={i} dir="auto" className="wrap-anywhere">{need}</li>)}</ul>
      <p className="text-label-sm text-secondary">{t('specs.recovery.tree.new.needs.text')}</p>
    </Card>
  )
}

export function WhereTheyDiffer({ found, known = 0, isKept = false, onShow }: { found: readonly FoundDifference[]; /** So many that earlier runs found: their reports have them. */ known?: number; /** Nothing is written, so nothing gets a flag. */ isKept?: boolean; onShow(id: string): void }) {
  const { t } = useTranslation()
  const earlier = known > 0 && <p className="text-label-sm text-secondary wrap-anywhere" data-tree-known={known}>{t('specs.recovery.tree.differences.known', { count: known, number: formatNumber(known) })}</p>
  if (found.length === 0) return earlier || null
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-xl border border-info/50 bg-info-tint p-4" aria-label={t('specs.recovery.tree.differences.label')} data-tree-card="differences" data-tree-differences={found.length}>
      <h3 className="flex min-w-0 items-start gap-2 text-label font-semibold"><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" /><span className="min-w-0 wrap-anywhere">{t('specs.recovery.tree.differences.title', { count: found.length, number: formatNumber(found.length) })}</span></h3>
      <p className="text-label-sm">{t(isKept ? 'specs.recovery.tree.built.differ' : 'specs.recovery.tree.differences.text')}</p>
      {earlier}
      <details className="min-w-0 text-label-sm">
        <summary className="cursor-pointer py-1.5 font-medium">{t('specs.recovery.tree.differences.show')}</summary>
        <ul className="flex min-w-0 flex-col divide-y divide-border">
          {found.map(({ feature, text }, i) => (
            <li key={i} className="flex min-w-0 flex-col gap-0.5 py-2">
              <button type="button" dir="auto" className="w-fit max-w-full rounded-sm text-start font-medium underline underline-offset-2 wrap-anywhere hover:text-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none pointer-coarse:min-h-11" onClick={() => onShow(feature.id)} data-tree-difference-of={feature.id}>{feature.name}</button>
              <span dir="auto" className="whitespace-pre-line wrap-anywhere">{text}</span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
