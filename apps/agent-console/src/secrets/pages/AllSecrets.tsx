/** All secrets of the area that have a name, with a search and three filters. The one that is open stands below the list, or alone where the window is narrow. */
import { startOf } from '@nexgile/agent-spec/cut'
import { type ReactNode, useEffect, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { SettingsOff } from '../../new-parts/SettingsOff.tsx'
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, MayCome, Page } from '../../ui/Page.tsx'
import { useIsWide } from '../../ui/use-is-wide.ts'
import { NOT_YET, useLastKnown } from '../../ui/use-last-known.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { ALL, type Asked, askedOf, FILTERS, secretsPath } from '../address.ts'
import { usesIn } from '../keys.ts'
import { NewSecret } from './SecretForm.tsx'
import { LeftBehind } from './LeftBehind.tsx'
import { OneSecret } from './OneSecret.tsx'
import { SecretList } from './SecretList.tsx'

/** So many stand in the list at once. */
const PAGE = 50
/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 5
/** From this width on, the list and the one that is open stand on the page together. */
const TOGETHER = 900
/** A person who writes does not want a new address with each letter. */
const WRITTEN_MS = 400

type All = Answer<'secrets.list'>

export function AllSecrets({ area, name }: { area: AreaOfMe; name: string | null }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const place = usePlace()
  const asked = askedOf(address.query())
  const known = useAnswer('secrets.list', { params: { area: area.id }, query: { ...(asked.find && { search: startOf(asked.find, 200) }), ...(asked.only && { only: asked.only }), ...(asked.after && { after: asked.after }), limit: PAGE } })
  // how many there are of each kind stays while the page looks for something else
  const last = useLastKnown<All>(known.data, area.id)
  const { counts, mayChange = false, leftBehind = [] } = last ?? {}
  const isWide = useIsWide(TOGETHER)

  const [find, setFind] = useState(asked.find)
  // the button "back", or the link to this page in the navigation. The address knows no space at the end, so whoever pauses between two words keeps theirs
  useEffect(() => {
    const there = askedOf(address.query()).find
    setFind((now) => (now.trim() === there ? now : there))
  }, [address, place])
  useEffect(() => {
    const wanted = find.trim()
    if (wanted === asked.find) return
    const timer = setTimeout(() => address.go(secretsPath(area.id, name, { ...asked, find: wanted, after: '' }), { replace: true }), WRITTEN_MS)
    return () => clearTimeout(timer)
  }, [find, asked.find, asked.only, name])
  const isLong = useIsLong(asked.find !== '' || (counts?.all ?? 0) > FEW)
  useHeard(() => (known.data && asked.find !== '' ? (known.data.secrets.length === 0 ? t('secrets.list.nothing') : t('secrets.list.count', { count: known.data.secrets.length })) : ''), { when: asked.find })

  const hasSettings = area.features?.includes('settings') === true
  /** What waits for another administrator is in no list yet. */
  const seesSettings = hasSettings && maySee({ needs: 'settings.list' }, area.roles)
  const settings = useAnswer('settings.list', { params: { area: area.id } }, { waits: !seesSettings })
  const waiting = (settings.data?.proposals ?? []).flatMap(({ name: setting }) => (setting.startsWith('secrets.') ? [visible(setting.slice('secrets.'.length))] : []))
  const refresh = (): void => void Promise.all([known.refresh(), hasSettings && settings.refresh()])
  // who presses right after the last letter takes the words along, before the address has them
  const words = find.trim() === asked.find ? {} : { find: find.trim(), after: '' }
  const to = (more: Partial<Asked>, one = name): string => secretsPath(area.id, one, { ...asked, ...more, ...words })
  const one = name !== null && <OneSecret key={name} area={area} name={name} back={to({}, null)} isAlone={!isWide} changed={refresh} />
  if (one && !isWide) return one
  const { data } = known
  const isOff = !hasSettings && counts?.all === 0 && asked.after === '' && maySee({ needs: 'secrets.make' }, area.roles)
  return (
    <Page
      title={t('secrets.title')}
      open={name === null ? null : visible(name)}
      actions={mayChange && hasSettings && <NewSecret area={area.id} uses={usesIn(area)} known={known} refresh={refresh} open={(made) => address.go(secretsPath(area.id, made, ALL))} />}
    >
      <p className="-mt-3 mb-4 max-w-4xl text-secondary sm:-mt-6">{t('secrets.about')}</p>
      <div className="space-y-4">
        {seesSettings && <MayCome known={settings} />}
        {waiting.length > 0 && (
          <Notice title={t('secrets.waits', { names: waiting.join(', ') })}>
            <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
              {t('secrets.waits.see')}
            </Link>
          </Notice>
        )}
        <section aria-label={t('secrets.title')} className="min-w-0 rounded-lg border bg-paper">
          {(isLong || asked.only !== null || (counts?.all ?? 0) > 0) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
              {isLong && (
                <input type="search" aria-label={t('secrets.list.find')} placeholder={t('secrets.list.find')} value={find} maxLength={200} onChange={(event) => setFind(event.target.value)} className={`${FIELD} sm:max-w-64`} />
              )}
              <nav aria-label={t('secrets.list.filters')} className="flex flex-wrap gap-2">
                <FilterLink to={to({ only: null, after: '' })} isOn={asked.only === null} isUrgent={false}>
                  {t('secrets.only.all', { count: counts?.all ?? NOT_YET })}
                </FilterLink>
                {FILTERS.map((only) => (
                  <FilterLink key={only} to={to({ only, after: '' })} isOn={asked.only === only} isUrgent={only === 'soon' && (counts?.soon ?? 0) > 0}>
                    {t(`secrets.only.${only}`, { count: counts?.[only] ?? NOT_YET })}
                  </FilterLink>
                ))}
              </nav>
            </div>
          )}
          <KnownPart known={known}>
            {data &&
              (data.secrets.length === 0 ? (
                <div className="p-4 pt-0 first:pt-4">
                  <Notice title={counts?.all === 0 ? t('secrets.list.none') : undefined}>{isOff ? <SettingsOff area={area} says="secrets.list.none.off" /> : nothingOn(t, asked.after, t(counts?.all !== 0 ? 'secrets.list.nothing' : mayChange && hasSettings ? 'secrets.list.none.add' : 'secrets.list.none.wait'))}</Notice>
                </div>
              ) : (
                <SecretList secrets={data.secrets} open={name} timeZone={data.timeZone} isShort={name !== null} pathOf={(other) => to({}, other)} />
              ))}
            {data && (asked.after !== '' || data.next !== null) && (
              <div className="px-4 pb-4">
                <ListPages
                  label={t('secrets.list.pages')}
                  back={asked.after === '' ? null : { text: t('secrets.list.first'), go: () => address.go(to({ after: '' })) }}
                  on={data.next === null ? null : { text: t('secrets.list.next'), go: () => address.go(to({ after: data.next! })) }}
                />
              </div>
            )}
          </KnownPart>
        </section>
        {one}
        {leftBehind.length > 0 && <LeftBehind area={area.id} values={leftBehind} mayDelete={mayChange && hasSettings} timeZone={last!.timeZone} known={known} />}
      </div>
      {(counts?.all ?? 0) + leftBehind.length > 0 && <AreaClock timeZone={last!.timeZone} />}
    </Page>
  )
}

const FilterLink = ({ to, isOn, isUrgent, children }: { to: string; isOn: boolean; isUrgent: boolean; children: ReactNode }) => (
  <Link
    to={to}
    aria-current={isOn ? 'true' : undefined}
    className={`inline-flex min-h-7 items-center rounded-2xl border px-2.5 text-label font-medium pointer-coarse:min-h-11 ${isOn ? 'border-accent bg-accent-tint' : isUrgent ? 'border-info/40 bg-info-tint hover:bg-fill-hover' : 'border-subtle bg-paper hover:bg-fill-hover'}`}
  >
    {children}
  </Link>
)
