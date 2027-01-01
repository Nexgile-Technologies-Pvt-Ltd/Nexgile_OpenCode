/**
 * Where the index of a knowledge base lies (KBS-7, KNW-1, docs/agents/company-index.md): the stores that a company may have, and the form for one of
 * them. It is for administrators, because the index then decides who sees which part.
 */
import { type ReactNode, useRef, useState } from 'react'
import { KeepsTyped, type TypedNow } from '../../connections/typed.ts'
import { withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { basePath } from '../address.ts'
import { storesCompared, storesShown, type Use } from '../index-names.ts'
import { Stores } from './Stores.tsx'
import { UsedNow } from './UsedNow.tsx'
import { WhatStoresDo } from './WhatStoresDo.tsx'

/** Whoever only looks which index is used needs no form. */
const FORM = { path: 'knowledge-bases/index-form', load: async () => (await withLateTexts(import('./IndexForm.tsx'), 'bases', 'bases.index', 'changes', 'connect', 'connect.field', 'setting')).IndexForm }
const OF_FILE = { path: 'knowledge-bases/index-of-file', load: async () => (await withLateTexts(import('./IndexOfFile.tsx'), 'bases.index', 'connect', 'connect.field', 'content.kind')).IndexOfFile }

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
  const [isAll, setAll] = useState(false)
  /** What somebody wants there goes along when they look at another store. */
  const [use, setUse] = useState<Use>('read')
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const { data } = known
  const waits = data && proposals.find(({ name }) => name === `connections.${data.connection}`)
  const isClosed = data && (data.whyNot === 'only_in_file' || data.now?.from === 'file')
  const asked = data?.now ? data.now.settings.store : address.query().get('store')
  const store = data?.stores.find((one) => one.store === asked) ?? null
  const { shown, left } = storesShown(data?.stores ?? [], store, isAll)
  const compared = storesCompared(data?.stores ?? [], store, isAll)
  /** The form of a store, or the place where it will stand, and beside it what each store does. Where there is no room for both, one stands below the other. `choose`: what a press on one of the two buttons does. */
  const compares = (form: ReactNode, use: Use, choose: ((use: Use) => void) | null): ReactNode => (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {form}
      <WhatStoresDo stores={compared} chosen={store} use={use} choose={choose} count={data?.stores.length ?? 0} showAll={() => setAll(true)} />
    </div>
  )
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
              <div ref={box} className="space-y-4">
                {data.now ? <p className="text-label text-secondary">{t('bases.index.stores.fixed')}</p> : <Stores area={area.id} base={base} shown={shown} left={left} showAll={() => setAll(true)} chosen={store} />}
                {store ? (
                  <OpenPage page={FORM} key={store.store} area={area} me={me} base={base} data={data} store={store} settings={settings} proposals={proposals} at={all.at === null || known.at === null ? null : Math.min(all.at, known.at)} refresh={shared.refresh} use={use} setUse={setUse} compares={data.now ? null : compares} />
                ) : (
                  compares(
                    <p className="max-w-prose rounded-lg border border-subtle bg-paper p-4 text-secondary">{t('bases.index.choose')}</p>,
                    data.whyNot === 'has_documents' ? 'write' : use,
                    data.whyNot === 'has_documents'
                      ? null
                      : (next) => {
                          setUse(next)
                          focusOn(() => box.current?.querySelector<HTMLElement>('[data-store] a, select'))
                        },
                  )
                )}
              </div>
            </KeepsTyped>
          )}
        </div>
      )}
      {data?.own?.since && <AreaClock timeZone={data.now?.timeZone} />}
    </Page>
  )
}
