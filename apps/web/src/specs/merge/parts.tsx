/** RPL-8: the pieces of the page of products that become one: the products with their sums, a row with its choice, the target's tree. */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Bot, Check, CircleDashed, FileText, Pencil, Sparkles, Split, Trash2, Undo2 } from 'lucide-react'
import type { MergeFeature, MergeRule, MergeSide, ProductMerge, ProductMergeRow, ProductMergeTree } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { demandsHref } from '../demands/model'
import { PersonName } from '../open-points/parts'
import { featurePath, parityPath, projectSettingsPath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { LETTERS, mayChange, nameOfSide, notDropped, RISK_KEYS } from './model'

const SMALL = 'h-8 gap-1.5 px-2'
const BADGE = 'inline-flex w-fit max-w-full shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-label-sm'
const NOTE = 'border border-info/50 bg-info-tint'
const LINK = 'text-accent underline underline-offset-2'
export const LIST = 'flex min-w-0 flex-col divide-y divide-border rounded-md border border-border'

/** A product by its letter; its name is said to who cannot see that the letter belongs to it. */
export function Letter({ merge, side }: { merge: Pick<ProductMerge, 'sides'>; side: MergeSide }) {
  return (
    <span className="grid size-6 shrink-0 place-items-center rounded bg-foreground/10 text-label-sm font-semibold" title={nameOfSide(merge, side)}>
      <span aria-hidden="true">{LETTERS[side]}</span>
      <span className="sr-only">{nameOfSide(merge, side)}</span>
    </span>
  )
}

/** "41 of 55 rows have a choice", as a sentence and as a bar. */
export function Progress({ counts }: { counts: ProductMerge['counts'] }) {
  const { t } = useTranslation()
  const chosen = counts.rows - counts.open
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-merge-chosen={chosen} data-merge-rows={counts.rows} data-merge-common={counts.common}>
      <p className="text-label font-semibold">{t('specs.productMerge.progress', { count: counts.rows, formatted: formatNumber(counts.rows), chosen: formatNumber(chosen) })}</p>
      <p className="text-label-sm text-foreground/80">{t('specs.productMerge.common', { count: counts.common, formatted: formatNumber(counts.common) })}</p>
      <div aria-hidden="true" className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-foreground/10">
        <div className="h-full rounded-full bg-accent" style={{ width: `${counts.rows === 0 ? 0 : (chosen / counts.rows) * 100}%` }} />
      </div>
    </div>
  )
}

const PART_KEYS = { taken: 'specs.productMerge.side.taken', other: 'specs.productMerge.side.other', new: 'specs.productMerge.side.new', drop: 'specs.productMerge.side.drop', open: 'specs.productMerge.side.open' } as const
const STATE_KEYS = { gone: 'specs.productMerge.side.projectGone', folder: 'specs.productMerge.side.folderGone', hidden: 'specs.productMerge.side.hidden' } as const

/** Each product with what becomes of its features: the parts add up to all of them. */
export function Sides({ merge, orgSlug, projectKey }: { merge: ProductMerge; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  return (
    <ul className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label={t('specs.productMerge.sides')}>
      {merge.sides.map((s) => {
        const note = s.state === 'project_gone' ? STATE_KEYS.gone : s.state === 'folder_gone' ? STATE_KEYS.folder : s.mayRead ? null : STATE_KEYS.hidden
        return (
          <li key={s.side} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3 text-label-sm" data-merge-side={s.side} data-merge-total={s.features.total}>
            <p className="flex min-w-0 items-center gap-2">
              <Letter merge={merge} side={s.side} />
              <span id={`merge-side-${s.side}`} className="min-w-0 font-semibold wrap-anywhere">{nameOfSide(merge, s.side)}</span>
            </p>
            <p>{t('specs.productMerge.side.total', { count: s.features.total, formatted: formatNumber(s.features.total) })}</p>
            <dl className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5">
              {(Object.keys(PART_KEYS) as Array<keyof typeof PART_KEYS>).map((part) => (
                <div key={part} className="contents">
                  <dt className="text-foreground/80">{t(PART_KEYS[part])}</dt>
                  <dd className="text-end tabular-nums" data-merge-part={part}>{formatNumber(s.features[part])}</dd>
                </div>
              ))}
            </dl>
            {s.parity.waiting > 0 && <p className={`w-fit rounded px-1.5 py-0.5 ${NOTE}`} data-merge-waiting={s.parity.waiting}>{t('specs.productMerge.side.waiting', { count: s.parity.waiting, formatted: formatNumber(s.parity.waiting) })}</p>}
            {s.parity.notDropped > 0 && <p className={`w-fit rounded px-1.5 py-0.5 ${NOTE}`} data-merge-not-dropped={s.parity.notDropped}>{t('specs.productMerge.side.notDropped', { count: s.parity.notDropped, formatted: formatNumber(s.parity.notDropped) })}</p>}
            {note && <p className={`w-fit rounded px-1.5 py-0.5 ${NOTE}`} data-merge-side-note="">{t(note)}</p>}
            <ShellLink href={`${parityPath(orgSlug, projectKey)}?plan=${s.planId}`} className={`w-fit ${LINK}`} aria-describedby={`merge-side-${s.side}`} data-merge-parity="">{t('specs.productMerge.side.list')}</ShellLink>
          </li>
        )
      })}
    </ul>
  )
}

/** The clauses of contracts that ask for a feature. */
export function Promises({ feature, orgSlug, projectKey }: { feature: Pick<MergeFeature, 'promises' | 'morePromises'>; orgSlug: string; projectKey: string | null }) {
  const { t } = useTranslation()
  const { promises, morePromises } = feature
  if (promises.length + morePromises === 0) return null
  return (
    <ul className={`flex min-w-0 flex-col gap-0.5 rounded px-2 py-1 ${NOTE}`} aria-label={t('specs.productMerge.promised')} data-merge-promises={promises.length + morePromises}>
      {promises.map((p) => {
        const name = p.number ? t('specs.productMerge.clause', { list: p.list, number: p.number }) : p.list
        return (
          <li key={p.demandId} className="wrap-anywhere">
            {projectKey ? <ShellLink href={demandsHref(orgSlug, projectKey, { list: p.listId, demand: p.demandId })} className={LINK}>{name}</ShellLink> : <span className="font-medium">{name}</span>}: <q>{p.text}</q>
          </li>
        )
      })}
      {morePromises > 0 && <li>{t('specs.productMerge.morePromises', { count: morePromises, formatted: formatNumber(morePromises) })}</li>}
    </ul>
  )
}

function Feature({ merge, feature: f, orgSlug }: { merge: ProductMerge; feature: MergeFeature; orgSlug: string }) {
  const { t } = useTranslation()
  const key = merge.sides.find((s) => s.side === f.side)?.project?.key ?? null
  const facts = [
    ...(f.customers === null ? [] : [t('specs.productMerge.row.customersAre', { count: f.customers, formatted: formatNumber(f.customers) })]),
    ...(f.since === null ? [] : [t('specs.productMerge.row.sinceIs', { year: String(f.since) })]),
    ...(f.risk === null ? [] : [t('specs.productMerge.row.riskIs', { risk: t(RISK_KEYS[f.risk]) })]),
    ...(f.cost === null ? [] : [t('specs.productMerge.row.costIs', { cost: f.cost })]),
    ...(f.rules === null ? [] : [t('specs.productMerge.row.rules', { count: f.rules, formatted: formatNumber(f.rules) })]),
  ]
  return (
    <li className="flex min-w-0 items-start gap-2" data-merge-feature={f.side}>
      <Letter merge={merge} side={f.side} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="wrap-anywhere">
          {f.above.length > 0 && <span className="text-foreground/70">{f.above.join(' › ')} › </span>}
          {f.document && key ? <ShellLink href={featurePath(orgSlug, key, f.document.name)} className={LINK}>{f.title}</ShellLink> : <span className="font-medium">{f.title}</span>}
          {f.gone && <span className="text-foreground/70"> {t('specs.productMerge.row.gone')}</span>}
        </p>
        {facts.length > 0 && (
          <ul className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 text-foreground/80">
            {facts.map((words) => <li key={words} className="wrap-anywhere">{words}</li>)}
          </ul>
        )}
        <Promises feature={f} orgSlug={orgSlug} projectKey={key} />
      </div>
    </li>
  )
}

function Rules({ merge, rules }: { merge: ProductMerge; rules: readonly MergeRule[] }) {
  const { t } = useTranslation()
  if (rules.length === 0) return null
  return (
    <details>
      <summary className="w-fit cursor-pointer rounded-sm text-foreground/80 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">{t('specs.productMerge.difference.rules', { count: rules.length, formatted: formatNumber(rules.length) })}</summary>
      <ul className="mt-1 flex min-w-0 flex-col gap-1">
        {rules.map((r) => (
          <li key={r.ruleId} className="flex min-w-0 items-start gap-2" data-merge-rule={r.side}>
            <Letter merge={merge} side={r.side} />
            <span className="min-w-0 flex-1 wrap-anywhere">{r.ref && <span className="font-medium">{r.ref} </span>}{r.text}{r.code && <code className="ms-1 text-foreground/80">{r.code}</code>}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

/** What was chosen, by its word and its sign. */
export function ChoiceBadge({ merge, choice }: { merge: ProductMerge; choice: ProductMergeRow['choice'] }) {
  const { t } = useTranslation()
  const kind = choice?.kind ?? 'open'
  const [Icon, look, words] = {
    open: [CircleDashed, 'border border-border text-foreground/80', t('specs.productMerge.choice.open')] as const,
    side: [ArrowRight, 'bg-accent-tint text-accent', choice?.side ? t('specs.productMerge.choice.side', { name: nameOfSide(merge, choice.side) }) : ''] as const,
    new: [Sparkles, 'bg-accent-tint text-accent', t('specs.productMerge.choice.new')] as const,
    drop: [Trash2, 'border border-border bg-foreground/5 text-foreground', t('specs.productMerge.choice.drop')] as const,
  }[kind]
  return (
    <span className={`${BADGE} ${look}`} data-merge-choice={kind}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{words}</span>
    </span>
  )
}

export interface RowActs {
  onTick(row: ProductMergeRow, on: boolean): void
  onChoose(row: ProductMergeRow): void
  onOpenAgain(row: ProductMergeRow): void
  onEdit(row: ProductMergeRow): void
  onSplit(row: ProductMergeRow): void
  onAnswer(row: ProductMergeRow, answer: 'accept' | 'refuse'): void
}

function Proposal({ merge, row, busy, onAnswer }: { merge: ProductMerge; row: ProductMergeRow; busy: boolean; onAnswer: RowActs['onAnswer'] }) {
  const { t } = useTranslation()
  const p = row.proposal
  if (!p) return null
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 rounded-md px-3 py-2 ${NOTE}`} data-merge-proposal={p.same ? 'same' : 'difference'}>
      <p className="flex min-w-0 items-start gap-1.5">
        <Bot aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 whitespace-pre-wrap wrap-anywhere">{p.same ? t('specs.productMerge.proposal.same', { name: p.same.name, product: p.same.sides.map((s) => nameOfSide(merge, s)).join(', ') }) : t('specs.productMerge.proposal.difference', { text: p.difference })}</span>
      </p>
      <Rules merge={merge} rules={p.rules} />
      {merge.mayEdit && row.mayRead && (
        <div className="flex min-w-0 flex-wrap gap-2">
          <SecondaryButton className={SMALL} disabled={busy} onClick={() => onAnswer(row, 'accept')} data-merge-accept=""><Check aria-hidden="true" className="size-4 shrink-0" />{t(p.same ? 'specs.productMerge.proposal.join' : 'specs.productMerge.proposal.keep')}</SecondaryButton>
          <SecondaryButton className={SMALL} disabled={busy} onClick={() => onAnswer(row, 'refuse')} data-merge-refuse="">{t(p.same ? 'specs.productMerge.proposal.notSame' : 'specs.productMerge.proposal.refuse')}</SecondaryButton>
        </div>
      )}
    </div>
  )
}

/** One thing that the products do: its features, how they differ, and what is chosen. */
export function Row({ merge, row, orgSlug, projectKey, ticked, busy, acts }: { merge: ProductMerge; row: ProductMergeRow; orgSlug: string; projectKey: string; ticked: boolean; busy: boolean; acts: RowActs }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const id = useId()
  const change = mayChange(row, merge)
  const button = (words: string, icon: ReactNode, onClick: () => void, mark: Record<string, string>) => (
    <SecondaryButton className={SMALL} disabled={busy} onClick={onClick} aria-describedby={id} {...mark}>{icon}{words}</SecondaryButton>
  )
  const { choice, difference, touched, made } = row
  const back = notDropped(row)
  return (
    <li className="flex min-w-0 flex-col gap-2.5 px-3 py-3 text-label-sm sm:px-4" data-merge-row={row.id}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        {change && <input type="checkbox" className="size-4 shrink-0" checked={ticked} disabled={busy} onChange={(event) => acts.onTick(row, event.target.checked)} aria-labelledby={id} data-merge-tick="" />}
        <h3 id={id} className="min-w-0 text-label font-semibold wrap-anywhere">{row.name}</h3>
        <ChoiceBadge merge={merge} choice={choice} />
        {made?.document && <ShellLink href={featurePath(orgSlug, projectKey, made.document.name)} className={`inline-flex min-w-0 items-center gap-1 ${LINK}`} aria-describedby={id} data-merge-made=""><FileText aria-hidden="true" className="size-4 shrink-0" />{t('specs.productMerge.row.made')}</ShellLink>}
      </div>
      <ul className="grid min-w-0 gap-3 lg:grid-cols-2">{row.features.map((f) => <Feature key={f.id} merge={merge} feature={f} orgSlug={orgSlug} />)}</ul>
      {difference && (
        <div className="flex min-w-0 flex-col gap-1" data-merge-difference={difference.from}>
          <p className="whitespace-pre-wrap wrap-anywhere"><span className="font-medium">{t('specs.productMerge.difference.label')}</span> {difference.text}</p>
          {difference.outOfDate && <p className={`w-fit max-w-full rounded px-1.5 py-0.5 ${NOTE}`} data-merge-out-of-date="">{t('specs.productMerge.difference.outOfDate')}</p>}
          <Rules merge={merge} rules={difference.rules} />
        </div>
      )}
      <Proposal merge={merge} row={row} busy={busy} onAnswer={acts.onAnswer} />
      {choice && (
        <div className="flex min-w-0 flex-col gap-0.5" data-merge-reason="">
          <p className="whitespace-pre-wrap wrap-anywhere"><span className="font-medium">{t('specs.productMerge.choice.because')}</span> {choice.reason}</p>
          <p className="text-foreground/80">
            {choice.owner && <>{t('specs.productMerge.choice.owner')} <PersonName name={choice.owner.name} />. </>}
            {choice.by?.name ? t('specs.productMerge.choice.by', { name: choice.by.name, time: dateTime(choice.at) }) : t('specs.productMerge.choice.at', { time: dateTime(choice.at) })}
          </p>
          {touched && touched.customers + touched.unknown > 0 && (
            <p data-merge-touched={touched.customers}>
              {touched.customers > 0 && t('specs.productMerge.touched.customers', { count: touched.customers, formatted: formatNumber(touched.customers) })}{touched.customers > 0 && touched.unknown > 0 && ' '}
              {touched.unknown > 0 && t('specs.productMerge.touched.unknown', { count: touched.unknown, formatted: formatNumber(touched.unknown) })}
            </p>
          )}
        </div>
      )}
      {back.length > 0 && (
        <p className={`w-fit max-w-full rounded px-1.5 py-0.5 wrap-anywhere ${NOTE}`} data-merge-row-not-dropped="">
          {t('specs.productMerge.row.notDropped', { names: back.map((f) => f.title).join(', ') })}{' '}
          <ShellLink href={`${parityPath(orgSlug, projectKey)}?plan=${merge.sides.find((s) => s.side === back[0]!.side)!.planId}`} className={LINK} aria-describedby={id}>{t('specs.productMerge.side.list')}</ShellLink>
        </p>
      )}
      {merge.mayEdit && !row.mayRead && <p className="text-foreground/80" data-merge-hidden="">{t('specs.productMerge.row.hidden')}</p>}
      {merge.mayEdit && row.mayRead && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {change && button(t(choice ? 'specs.productMerge.choose.again' : 'specs.productMerge.choose.open'), <Check aria-hidden="true" className="size-4 shrink-0" />, () => acts.onChoose(row), { 'data-merge-choose': '' })}
          {change && choice && button(t('specs.productMerge.choose.takeBack'), <Undo2 aria-hidden="true" className="size-4 shrink-0" />, () => acts.onOpenAgain(row), { 'data-merge-open-again': '' })}
          {button(t('specs.productMerge.row.edit'), <Pencil aria-hidden="true" className="size-4 shrink-0" />, () => acts.onEdit(row), { 'data-merge-edit': '' })}
          {change && row.features.length > 1 && button(t('specs.productMerge.split.open'), <Split aria-hidden="true" className="size-4 shrink-0" />, () => acts.onSplit(row), { 'data-merge-split': '' })}
        </div>
      )}
    </li>
  )
}

/** The target's features as the choices make them, and the rows that nobody chose for. */
export function Tree({ merge, tree, orgSlug, projectKey }: { merge: ProductMerge; tree: ProductMergeTree; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  const { nodes, open, variants } = tree
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {variants.length > 0 && (
        <p className={`max-w-3xl rounded-md px-3 py-2 text-label-sm wrap-anywhere ${NOTE}`} data-merge-variants={variants.length}>
          {t('specs.productMerge.tree.variants', { count: variants.length, codes: variants.join(', ') })}{' '}
          <ShellLink href={projectSettingsPath(orgSlug, projectKey, 'variants')} className={LINK}>{t('specs.productMerge.tree.variantsOpen')}</ShellLink>
        </p>
      )}
      {nodes.length === 0 ? (
        <p className="text-label-sm text-foreground/80" data-merge-no-tree="">{t('specs.productMerge.tree.empty')}</p>
      ) : (
        <ul className={LIST} aria-label={t('specs.productMerge.tree.title')} data-merge-nodes={nodes.length}>
          {nodes.map((n) => (
            <li key={n.row} className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2 text-label-sm" style={{ paddingInlineStart: `${0.75 + (n.level - 1) * 1.25}rem` }} data-merge-node={n.level}>
              {n.side ? <Letter merge={merge} side={n.side} /> : <Sparkles aria-label={t('specs.productMerge.choice.new')} role="img" className="mx-1 size-4 shrink-0" />}
              <span className="sr-only">{t('specs.productMerge.tree.level', { level: formatNumber(n.level) })}</span>
              {n.document ? <ShellLink href={featurePath(orgSlug, projectKey, n.document.name)} className={`min-w-0 wrap-anywhere ${LINK}`}>{n.document.title}</ShellLink> : <span className="min-w-0" {...nameProps(n.name, 300)} />}
              {!n.document && <span className="text-foreground/70">{t('specs.productMerge.tree.notMade')}</span>}
            </li>
          ))}
        </ul>
      )}
      {open.total > 0 && (
        <details className="min-w-0 rounded-md border border-border px-3 py-2 text-label-sm" open={open.total <= 20} data-merge-open={open.total}>
          <summary className="w-fit cursor-pointer rounded-sm font-medium focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">{t('specs.productMerge.tree.open', { count: open.total, formatted: formatNumber(open.total) })}</summary>
          <ul className="mt-2 flex list-disc flex-col gap-0.5 ps-5">
            {open.rows.map((r) => <li key={r.row} className="wrap-anywhere">{r.name}</li>)}
            {open.total > open.rows.length && <li className="list-none">{t('specs.productMerge.tree.moreOpen', { count: open.total - open.rows.length, formatted: formatNumber(open.total - open.rows.length) })}</li>}
          </ul>
        </details>
      )}
    </div>
  )
}
