/** Where the index of a knowledge base can lie (KNW-1, #2155): here, or in one of the stores that a company may have. The one that is chosen has its form below. */
import { type ReactNode, useId, useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Icon } from '../../ui/Icon.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useIsWide } from '../../ui/use-is-wide.ts'
import { indexPath } from '../address.ts'
import { atText, firstStores, type Store } from '../index-names.ts'

/** The colours take turns, so that a name is found again by more than its first letter. They mean nothing. */
const COLORS = ['bg-accent-tint text-accent', 'bg-info-tint text-info', 'bg-kind-differs-tint text-kind-differs']
const CARD = 'flex h-full min-h-16 w-full items-center gap-3 rounded-lg border px-3 py-2 text-start'
/** Of the others, so many are named on their card. */
const NAMED = 3

export function Stores({ area, base, stores, chosen }: { area: string; base: string; stores: readonly Store[]; chosen: Store | null }) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const id = useId()
  const isWide = useIsWide(768)
  const focusOn = useFocusAfterDrawing()
  const { first, more } = firstStores(stores)
  const [isOpen, setOpen] = useState(false)
  if (!isWide) {
    return (
      <div>
        <label htmlFor={id} className="mb-1 block text-label font-medium">
          {t('bases.index.stores')}
        </label>
        <select id={id} value={chosen?.store ?? ''} className={FIELD} onChange={(event) => address.go(indexPath(area, base, event.target.value), { replace: true })}>
          {!chosen && <option value="">{t('bases.index.stores.none')}</option>}
          {[...first, ...more].map((one) => (
            <option key={one.store} value={one.store}>
              {visible(one.title)}
            </option>
          ))}
        </select>
      </div>
    )
  }
  const isAll = isOpen || more.length === 0 || (chosen !== null && more.includes(chosen))
  return (
    <nav aria-label={t('bases.index.stores')}>
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4">
        <li className={`${CARD} bg-fill-hover`}>
          <Inside letter={t('bases.index.here')} at={0} name={t('bases.index.here')} about={t('bases.index.here.more')} />
        </li>
        {(isAll ? [...first, ...more] : first).map((one, at) => {
          const isChosen = one === chosen
          return (
            <li key={one.store} data-store={one.store}>
              <Link to={indexPath(area, base, one.store)} aria-current={isChosen ? 'page' : undefined} className={`${CARD} ${isChosen ? 'border-accent bg-accent-tint' : 'bg-paper hover:bg-fill-hover'}`}>
                <Inside letter={one.title} at={at + 1} name={visible(one.title)} about={atText(texts, one.store)}>
                  {isChosen && <Icon name="check" className="size-4 shrink-0 text-accent" />}
                </Inside>
              </Link>
            </li>
          )
        })}
        {!isAll && (
          <li>
            <button
              type="button"
              aria-expanded={false}
              className={`${CARD} bg-fill-hover hover:bg-fill-selected`}
              onClick={(event) => {
                const list = event.currentTarget.closest('ul')
                setOpen(true)
                focusOn(() => list?.querySelector<HTMLElement>(`[data-store="${more[0]!.store}"] a`) ?? null)
              }}
            >
              <Inside letter={String(more.length)} at={0} name={t('bases.index.stores.more', { count: more.length })} about={`${more.slice(0, NAMED).map(({ title }) => visible(title)).join(', ')}${more.length > NAMED ? ' …' : ''}`} />
            </button>
          </li>
        )}
      </ul>
    </nav>
  )
}

const Inside = ({ letter, at, name, about, children }: { letter: string; at: number; name: string; about: string; children?: ReactNode }) => (
  <>
    <span aria-hidden className={`grid size-9 shrink-0 place-items-center rounded-lg text-label font-semibold ${COLORS[at % COLORS.length]}`}>
      {/^\d+$/.test(letter) ? letter : [...visible(letter)][0]?.toUpperCase()}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block font-semibold break-words">{name}</span>
      <span className="block text-label break-words text-secondary">{about}</span>
    </span>
    {children}
  </>
)
