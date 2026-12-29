/**
 * Where a knowledge base is searched in place of the database of the Runtime (KBS-7, docs/agents/company-index.md): on the left the stores that a company
 * may have, on the right the form for one of them. It is for administrators, because the index then decides who sees which part.
 */
import { type ReactNode, useId, useState } from 'react'
import { KeepsTyped, type TypedNow } from '../../connections/typed.ts'
import { withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Icon } from '../../ui/Icon.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { useIsWide } from '../../ui/use-is-wide.ts'
import { basePath, indexPath } from '../address.ts'
import { type IndexNow, signInText, type Store } from '../index-names.ts'
import { UsedNow } from './UsedNow.tsx'

/** Whoever only looks which index is used needs no form. */
const FORM = { path: 'knowledge-bases/index-form', load: async () => (await withLateTexts(import('./IndexForm.tsx'), 'bases.index', 'changes', 'connect', 'setting')).IndexForm }
const OF_FILE = { path: 'knowledge-bases/index-of-file', load: async () => (await withLateTexts(import('./IndexOfFile.tsx'), 'bases.index', 'connect', 'content.kind')).IndexOfFile }

/** While vectors are written, their numbers move. */
const [WHILE_IT_FILLS_MS, USUAL_MS] = [3_000, 30_000]

export function ConnectIndex({ area, me, base }: { area: AreaOfMe; me: string; base: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const params = { area: area.id, base }
  const known = useAnswer('knowledge_bases.index', { params }, { every: (last) => (last?.own && last.own.state !== 'ready' ? WHILE_IT_FILLS_MS : USUAL_MS) })
  const title = useAnswer('knowledge_bases.get', { params }).data?.title ?? base
  const { settings, proposals, known: all, shared } = useSettings(area, { id: me }, () => void known.refresh())
  // a secret that somebody has typed stays when they look at another store, and nowhere else
  const [typed] = useState<TypedNow>(() => new Map())
  const { data } = known
  const waits = data && proposals.find(({ name }) => name === `connections.${data.connection}`)
  const isClosed = data && (data.whyNot === 'only_in_file' || data.now?.from === 'file')
  const asked = data?.now ? data.now.settings.store : address.query().get('store')
  const store = data?.stores.find((one) => one.store === asked)
  return (
    <Page
      title={t('bases.index.title')}
      of={t('bases.title')}
      known={known}
      above={
        <Link to={basePath(area.id, base, 'sources')} className="inline-flex min-h-8 max-w-full items-center gap-1 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
          <span aria-hidden>←</span> <span className="min-w-0 wrap-anywhere">{visible(title)}</span>
        </Link>
      }
    >
      <p className="-mt-3 mb-4 max-w-prose text-secondary sm:-mt-5">{t('bases.index.about')}</p>
      {data && (
        <div className="space-y-4">
          {waits && (
            <div id={waitsId(waits.name)} className="max-w-4xl">
              <Notice title={t('changes.waits')}>
                <p>{t('bases.index.waits')}</p>
                <Link to={areaPath(area.id, 'changes')} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
                  {t('bases.index.waits.look')}
                </Link>
              </Notice>
            </div>
          )}
          {data.now && <UsedNow area={area.id} base={base} now={data} me={me} waits={waits} at={known.at} setting={settings.find(({ name }) => name === `connections.${data.connection}`)} mayTakeAway={!isClosed} refresh={shared.refresh} />}
          {isClosed ? (
            <OpenPage page={OF_FILE} now={data.now} />
          ) : (
            <KeepsTyped value={typed}>
              <Beside list={<Stores area={area.id} base={base} stores={data.stores} chosen={store ?? null} isFixed={data.now !== null} />}>
                {store ? (
                  <OpenPage page={FORM} key={store.store} area={area} me={me} base={base} data={data} store={store} settings={settings} proposals={proposals} at={all.at === null || known.at === null ? null : Math.min(all.at, known.at)} refresh={shared.refresh} />
                ) : (
                  <p className="max-w-prose rounded-lg border border-subtle bg-paper p-4 text-secondary">{t('bases.index.choose')}</p>
                )}
              </Beside>
            </KeepsTyped>
          )}
        </div>
      )}
    </Page>
  )
}

const Beside = ({ list, children }: { list: ReactNode; children: ReactNode }) => (
  <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(16rem,24rem)_minmax(0,1fr)] lg:items-start">
    {list}
    <div className="min-w-0">{children}</div>
  </div>
)

/** The colours take turns, so that a name is found again by more than its first letter. They mean nothing. */
const COLORS = ['bg-accent-tint text-accent', 'bg-info-tint text-info', 'bg-kind-differs-tint text-kind-differs']

/** Each store with the ways to sign in there. `isFixed`: one is connected, and only its index can go. */
function Stores({ area, base, stores, chosen, isFixed }: { area: string; base: string; stores: IndexNow['stores']; chosen: Store | null; isFixed: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const id = useId()
  const isWide = useIsWide(1024)
  if (isFixed && !isWide) return null
  if (!isWide) {
    return (
      <div>
        <label htmlFor={id} className="mb-1 block text-label font-medium">
          {t('bases.index.stores')}
        </label>
        <select id={id} value={chosen?.store ?? ''} className={FIELD} onChange={(event) => address.go(indexPath(area, base, event.target.value), { replace: true })}>
          {!chosen && <option value="">{t('bases.index.stores.none')}</option>}
          {stores.map((one) => (
            <option key={one.store} value={one.store}>
              {visible(one.title)}
            </option>
          ))}
        </select>
      </div>
    )
  }
  return (
    <nav aria-label={t('bases.index.stores')} className="rounded-lg border bg-paper p-3">
      <ul>
        {stores.map((one, at) => {
          const isChosen = one === chosen
          const inside = (
            <>
              <span aria-hidden className={`grid size-9 shrink-0 place-items-center rounded-lg text-label font-semibold ${COLORS[at % COLORS.length]}`}>
                {[...visible(one.title)][0]?.toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold break-words">{visible(one.title)}</span>
                <span className="block text-label break-words text-secondary">{signInText(texts, one)}</span>
              </span>
              {isChosen && <Icon name="check" className="size-4 shrink-0 text-accent" />}
            </>
          )
          const look = 'flex min-h-11 items-center gap-3 rounded-lg px-3 py-2'
          return (
            <li key={one.store} data-store={one.store}>
              {isFixed && !isChosen ? (
                <span className={`${look} text-secondary`}>{inside}</span>
              ) : (
                <Link to={indexPath(area, base, one.store)} aria-current={isChosen ? 'page' : undefined} className={`${look} ${isChosen ? 'bg-accent-tint' : 'hover:bg-fill-hover'}`}>
                  {inside}
                </Link>
              )}
            </li>
          )
        })}
      </ul>
      {isFixed && <p className="px-3 pt-2 text-label text-secondary">{t('bases.index.stores.fixed')}</p>}
    </nav>
  )
}
