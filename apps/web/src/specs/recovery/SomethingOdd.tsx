/**
 * WLK-2: what the agents of a run noticed that is no feature and no difference (docs/specs/recovery-runs.md, "Something odd"): files about another
 * product, of which nothing is taken unless a person says that they are about this one, and texts that tell an agent what to do, which have no effect.
 * On the page of the tree and in the report.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import type { RecoveryOrder, RecoveryReport } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK, SPECS_LINK_ACTION } from '../components/specs-styles'
import { useSendOf } from '../hooks/use-send'
import { knowledgeFilePath } from '../paths'
import { Card } from './ProductTreeCards'
import { treeProblem } from './product-tree'

export type OddProduct = NonNullable<RecoveryReport['odd']>['products'][number]

interface OddProps {
  products: readonly OddProduct[]
  orders: readonly RecoveryOrder[]
  place: { orgSlug: string; projectKey: string }
  /** Null: nobody can change it here. */
  onUse?: ((fileId: string, use: boolean) => Promise<void>) | null
  /** The tree or the report is read again. */
  onRead?: () => void
  /** The run is over: the pages are written. */
  isOver?: boolean
}

/** Texts that are shown before somebody asks for all of them. */
const SHOWN = 5

export function SomethingOdd({ products, orders, place, onUse = null, onRead = () => undefined, isOver = false }: OddProps) {
  const { t } = useTranslation()
  const [said, setSaid] = useState('')
  const { busy, problem, send } = useSendOf(treeProblem, onRead)
  if (products.length + orders.length === 0) return null
  const use = (p: OddProduct) => void send(async () => {
    setSaid('')
    await onUse!(p.fileId, !p.isUsed)
    setSaid(t(p.isUsed ? 'specs.recovery.odd.saidLeft' : 'specs.recovery.odd.saidUsed', { file: p.file }))
  })
  const order = (o: RecoveryOrder) => (
    <li key={o.id} className="flex min-w-0 flex-col gap-0.5" data-odd-order={o.who}>
      <OrderPlace order={o} place={place} />
      <p className="wrap-anywhere"><q dir="auto" className="whitespace-pre-line text-foreground/80">{o.words}</q></p>
    </li>
  )
  return (
    <Card title={<span className="flex min-w-0 items-start gap-2"><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />{t('specs.recovery.odd.title')}</span>} data-tree-card="odd" data-odd={products.length + orders.length}>
      {products.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-3 text-label-sm">
          {products.map((p) => (
            <li key={p.fileId} className="flex min-w-0 flex-col items-start gap-0.5" data-odd-product={p.fileId} data-odd-used={p.isUsed}>
              <ShellLink href={knowledgeFilePath(place.orgSlug, place.projectKey, p.fileId)} className={`max-w-full font-medium wrap-anywhere ${SPECS_LINK}`}><bdi>{p.file}</bdi></ShellLink>
              <p className="wrap-anywhere">{t('specs.recovery.odd.other', { name: p.name })} <bdi>{p.why}</bdi></p>
              <p className="text-secondary wrap-anywhere">{t(p.isUsed ? 'specs.recovery.odd.used' : isOver ? 'specs.recovery.odd.wasLeft' : 'specs.recovery.odd.left')}</p>
              {onUse && <button type="button" className={`${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} aria-disabled={busy || undefined} aria-label={t(p.isUsed ? 'specs.recovery.odd.leaveNamed' : 'specs.recovery.odd.useNamed', { file: p.file })} onClick={() => use(p)} data-odd-use="">{t(p.isUsed ? 'specs.recovery.odd.leave' : 'specs.recovery.odd.use')}</button>}
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="text-label-sm wrap-anywhere empty:sr-only" data-odd-said="">{said}</p>
      <SpecsProblemNotice problem={problem} onRetry={onRead} />
      {orders.length > 0 && (
        <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-odd-orders={orders.length}>
          <p className="wrap-anywhere">{t('specs.recovery.odd.orders', { count: orders.length, formatted: formatNumber(orders.length) })}</p>
          <ul role="list" className="flex min-w-0 flex-col gap-2">{orders.slice(0, SHOWN).map(order)}</ul>
          {orders.length > SHOWN && (
            <details className="min-w-0">
              <summary className="cursor-pointer py-1.5 font-medium">{t('specs.recovery.odd.more', { count: orders.length - SHOWN, formatted: formatNumber(orders.length - SHOWN) })}</summary>
              <ul role="list" className="flex min-w-0 flex-col gap-2 pt-1">{orders.slice(SHOWN).map(order)}</ul>
            </details>
          )}
        </div>
      )}
    </Card>
  )
}

/** Where it stands: a file of Knowledge at the words, else the ticket or the line on its host. */
function OrderPlace({ order: { id, name, file, url }, place }: { order: RecoveryOrder; place: OddProps['place'] }) {
  const { t } = useTranslation()
  const link = `w-fit max-w-full font-medium wrap-anywhere ${SPECS_LINK}`
  if (file) return <ShellLink href={knowledgeFilePath(place.orgSlug, place.projectKey, file.id, { version: file.version, passage: id })} className={link}><bdi>{name}</bdi></ShellLink>
  if (url) return <a href={url} target="_blank" rel="noopener noreferrer nofollow" className={link} aria-label={t('specs.recovery.odd.opens', { place: name })}><bdi>{name}</bdi></a>
  return <bdi className="font-medium wrap-anywhere">{name}</bdi>
}
