/** What each store does itself, and what the Runtime does in its place (KNW-2, #2156), as the Runtime says it. It is for whoever has not decided yet, so it is about an index that is there already, or about a new one. */
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import type { Doing, Store, Use } from '../index-names.ts'

const PARTS = ['words', 'meaning', 'filter', 'rights'] as const satisfies readonly (keyof Doing)[]
const NOTHING: Doing = { words: 'no', meaning: 'no', filter: 'no', rights: 'no' }
/** Where the rows stand below each other, the words of one store stand in one line. */
const CELL = 'align-middle @max-md:me-4 @max-md:inline-block!'

export interface WhatStoresDoProps {
  stores: readonly Store[]
  chosen: Store | null
  /** Which kind of index the table is about. */
  use: Use
  /** Null: it can only be a new one here. */
  choose: ((use: Use) => void) | null
  /** Of all stores, also those that do not stand here. */
  count: number
  showAll(): void
}

export function WhatStoresDo({ stores, chosen, use, choose, count, showAll }: WhatStoresDoProps) {
  const { t } = useTexts()
  const columns = [{ id: 'store', name: t('bases.index.does.store') }, ...PARTS.map((part) => ({ id: part, name: t(`bases.index.does.${part}`) })), { id: 'rebuild', name: t('bases.index.does.rebuild') }]
  const all = stores.map((store) => ({ store, does: store.does[use] ?? NOTHING }))
  const hasNo = all.some(({ does }) => PARTS.some((part) => does[part] === 'no'))
  return (
    <section aria-labelledby="does" data-does={use} className="min-w-0 space-y-3 rounded-lg border bg-paper p-4">
      <div>
        <h2 id="does" className="text-title">
          {t('bases.index.does')}
        </h2>
        <p className="text-label text-secondary">{t(`bases.index.does.${use}`)}</p>
      </div>
      <div className="-mx-4">
        <Table label={t('bases.index.does')} columns={columns} look="short" isInCard>
          {all.map(({ store, does }) => (
            <Row key={store.store} data-does={store.store}>
              <RowName className={`align-middle @max-md:font-medium ${store === chosen ? 'font-semibold!' : ''}`}>{visible(store.title)}</RowName>
              {PARTS.map((part) => (
                <Cell key={part} of={part} className={CELL}>
                  {does[part] === 'there' ? t('bases.index.does.there') : <Pill tone={does[part] === 'here' ? 'info' : 'none'}>{t(`bases.index.does.${does[part]}`)}</Pill>}
                </Cell>
              ))}
              <Cell of="rebuild" className={CELL}>
                {use === 'read' ? t('bases.index.does.there') : store.does.write ? t('bases.index.does.noGap') : <Pill>{t('bases.index.does.no')}</Pill>}
              </Cell>
            </Row>
          ))}
        </Table>
      </div>
      <div className="space-y-1 text-label text-secondary">
        <p>{t(`bases.index.does.${use}.here`)}</p>
        {hasNo && <p>{t(`bases.index.does.${use}.no`)}</p>}
        <p>{t('bases.index.does.again')}</p>
      </div>
      {count > stores.length && (
        <button type="button" onClick={showAll} className="inline-flex min-h-8 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
          {t('bases.index.does.all', { count })}
        </button>
      )}
      {choose && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => choose('read')}>{t('bases.index.does.use.read')}</Button>
          {chosen?.writes === false ? <p className="self-center text-label text-secondary">{t('bases.index.does.never', { store: visible(chosen.title) })}</p> : <Button look="main" onClick={() => choose('write')}>{t('bases.index.does.use.write')}</Button>}
        </div>
      )}
    </section>
  )
}
