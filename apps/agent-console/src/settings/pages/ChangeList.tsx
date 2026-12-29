/** Every change of a setting of the area, the newest first, what waits for another administrator, and what can be changed. The address has the search in it. */
import type { ConsolePageProps } from '../../pages/index.ts'
import { timesIn, type Times } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { type Change, personName, settingName } from '../words.ts'
import { Proposals } from './Proposals.tsx'
import { GoBack } from './SettingButtons.tsx'
import { SettingsNow } from './SettingsNow.tsx'
import { useSettings } from './state.ts'

/** Below it, everything is on the page anyway. */
const FEW = 10

export function ChangeList({ area, me }: Pick<ConsolePageProps, 'area' | 'me'>) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [search, name, before] = [asked.get('search')?.trim() ?? '', asked.get('name') ?? '', asked.get('before') ?? '']
  const list = useAnswer('settings.changes', { params: { area: area.id }, query: { ...(search && { search }), ...(name && { name }), ...(before && { before: Number(before) }) } })
  const { known, settings, proposals, mayChange, shared, wayBack, settingsNow } = useSettings(area, me, () => void list.refresh())
  const changes = list.data?.changes ?? []
  const go = (query: Record<string, string>): void => {
    const text = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '')).toString()
    address.go(areaPath(area.id, 'changes') + (text && `?${text}`))
  }
  const isFiltered = search !== '' || name !== '' || before !== ''
  const isLong = useIsLong(isFiltered || changes.length > FEW || list.data?.next != null)
  const nothing = nothingOn(t, before, t(isFiltered ? 'changes.nothing' : 'changes.empty'))
  const timeZone = known.data?.timeZone ?? 'UTC'
  const now = new Date().toISOString()
  const times = timesIn(language, timeZone, changes.at(-1)?.at ?? now, now)
  // one that nobody can change any more is still what the address asks for
  const names = [...new Set([...settings.map((one) => one.name), ...(name ? [name] : [])])]
  return (
    <Page title={t('changes.title')} known={known}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('changes.explained')}</p>
      <div className="grid max-w-6xl items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid min-w-0 gap-6">
          {proposals.length > 0 && <Proposals settingsNow={settingsNow} times={times} mayChange={mayChange} {...shared} />}
          <section aria-labelledby="changes-all" className="min-w-0">
            <h2 id="changes-all" className="mb-2 text-title">
              {t('changes.all')}
            </h2>
            {isLong && (
              <ListForm values={{ search, name }} from={before} found={list.data ? { count: changes.length, hasMore: list.data.next !== null, nothing } : null} send={t('runs.list.find')} onSend={go}>
                <ListField label={t('changes.search')} className="min-w-0 flex-1 basis-56">
                  <input name="search" type="search" maxLength={200} defaultValue={search} className={FIELD} />
                </ListField>
                <ListField label={t('changes.setting')} className="min-w-0 basis-56 max-sm:basis-full">
                  <select name="name" defaultValue={name} className={FIELD}>
                    <option value="">{t('changes.setting.all')}</option>
                    {names.map((one) => (
                      <option key={one} value={one}>
                        {settingName(texts, one)}
                      </option>
                    ))}
                  </select>
                </ListField>
              </ListForm>
            )}
            <KnownPart known={list} isSecond>
              {changes.length === 0 ? (
                <Notice>{nothing}</Notice>
              ) : (
                <ol className="divide-y divide-subtle rounded-lg border bg-paper">
                  {changes.map((change) => {
                    const setting = wayBack(change)
                    return (
                      <li key={change.number} aria-labelledby={`change-${change.number}`} className="min-w-0 px-4 py-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                          <h3 id={`change-${change.number}`} className="min-w-0 font-medium wrap-anywhere">
                            <Link to={areaPath(area.id, 'changes', String(change.number))} className="underline-offset-2 hover:underline">
                              {settingName(texts, change.name)}
                              <span className="sr-only">:</span>
                              {' '}
                              <span className="ms-1 text-label font-normal text-secondary">{t('changes.number', { number: String(change.number) })}</span>
                            </Link>
                          </h3>
                          {settings.some((one) => one.change?.number === change.number && one.problem === null) && <span className="rounded-full bg-success-tint px-2 py-0.5 text-label font-medium">{t('changes.holds')}</span>}
                        </div>
                        <Facts change={change} times={times} />
                        {setting && (
                          <div className="mt-2">
                            <GoBack to={change.number} setting={setting} {...shared} />
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ol>
              )}
              {list.data && (
                <ListPages
                  label={t('changes.pages')}
                  back={before ? { text: t('changes.newestOnes'), go: () => go({ search, name }) } : null}
                  on={list.data.next === null ? null : { text: t('agents.list.more'), go: () => go({ search, name, before: String(list.data!.next) }) }}
                />
              )}
            </KnownPart>
            <p className="mt-4 text-label text-secondary">{t('runs.head.zone', { zone: timeZone })}</p>
          </section>
        </div>
        <SettingsNow settings={settings} mayChange={mayChange} {...shared} />
      </div>
    </Page>
  )
}

/** Who, when and why. */
export function Facts({ change: { by, approvedBy, at, reason, backTo }, times }: { change: Change; times: Times }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <>
      <p className="text-label wrap-anywhere text-secondary">
        {t('changes.by', { who: personName(texts, by), at: times.moment(at) })}
        {approvedBy && ` ${t('changes.agreedBy', { who: personName(texts, approvedBy) })}`}
      </p>
      <p className="text-label wrap-anywhere">{t('changes.reason.is', { reason: visible(reason) })}</p>
      {backTo !== null && <p className="text-label">{backTo === 0 ? t('changes.wentBack.file') : t('changes.wentBack', { number: String(backTo) })}</p>}
    </>
  )
}
