/** Every change of a setting of the area, the newest first, what waits for another administrator, and what can be changed. The address has the search in it. */
import { serverNow } from '@nexgile/ui/server-clock'
import { type ConsolePageProps, isHere } from '../../pages/index.ts'
import { timesIn, type Times } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { type Asked, askedOf, isDone, type Overview as Numbered, pathToChanges, RESULTS, timeQuery, whichQuery } from '../overview/asked.ts'
import { FILTER_PILL } from '../overview/Numbers.tsx'
import { NotDoneList } from '../overview/NotDoneList.tsx'
import { Overview, useNumbers } from '../overview/Overview.tsx'
import { TimeOfPage } from '../overview/Time.tsx'
import { numberIn, RESULT_NAMES } from '../overview/words.ts'
import { type Change, personName, settingName } from '../words.ts'
import { Proposals } from './Proposals.tsx'
import { GoBack } from './SettingButtons.tsx'
import { SettingsNow } from './SettingsNow.tsx'
import { useSettings } from './state.ts'

/** Below it, everything is on the page anyway. */
const FEW = 10

type Props = Pick<ConsolePageProps, 'area' | 'me'>
/** With the part `changes_overview`, the numbers of a time stand above the list, and the list has the same time and filters (SEE-6, docs/agents/audit-overview.md). */
export const ChangeList = (props: Props) => (isHere({ feature: 'changes_overview' }, props.area) ? <WithOverview {...props} /> : <List {...props} over={null} />)

function WithOverview(props: Props) {
  const { address } = useConsole()
  usePlace()
  const asked = askedOf(address.query())
  return <List {...props} over={{ asked, numbers: useNumbers(props.area.id, asked) }} />
}

function List({ area, me, over }: Props & { over: { asked: Asked; numbers: Shown<Numbered> } | null }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [search, name, before] = [asked.get('search')?.trim() ?? '', asked.get('name') ?? '', asked.get('before') ?? '']
  const isOfDone = over === null || isDone(over.asked.result)
  const more = over ? { ...timeQuery(over.asked), ...whichQuery(over.asked) } : { ...(search && { search }), ...(name && { name }) }
  const list = useAnswer('settings.changes', { params: { area: area.id }, query: { ...more, ...(isOfDone && before && { before: Number(before) }) } }, { waits: !isOfDone })
  const { known, settings, proposals, mayChange, shared, wayBack, settingsNow } = useSettings(area, me, () => void list.refresh())
  const changes = list.data?.changes ?? []
  const go = (query: Record<string, string>): void => {
    if (over) return address.go(pathToChanges(area.id, over.asked, query))
    const text = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '')).toString()
    address.go(areaPath(area.id, 'changes') + (text && `?${text}`))
  }
  const isFiltered = search !== '' || name !== '' || before !== '' || (over !== null && Object.keys(whichQuery(over.asked)).length > 0)
  const isLong = useIsLong(isFiltered || changes.length > FEW || list.data?.next != null)
  const isOfTime = over !== null && over.asked.days !== 'all'
  const nothing = nothingOn(t, before, t(isFiltered ? 'changes.nothing' : isOfTime ? 'changes.over.nothing' : 'changes.empty'))
  const [refused, outdated] = [over?.numbers.data?.sums.refused ?? 0, over?.numbers.data?.sums.outdated ?? 0]
  const timeZone = known.data?.timeZone ?? 'UTC'
  const now = new Date(serverNow()).toISOString()
  const times = timesIn(language, timeZone, changes.at(-1)?.at ?? now, now)
  // one that nobody can change any more is still what the address asks for
  const names = [...new Set([...settings.map((one) => one.name), ...(name ? [name] : [])])]
  return (
    <Page title={t('changes.title')} known={known} actions={over && <TimeOfPage area={area.id} asked={over.asked} shown={over.numbers.data ?? null} />}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('changes.explained')}</p>
      {over && proposals.length > 0 && <div className="mb-6 max-w-6xl"><Proposals settingsNow={settingsNow} times={times} mayChange={mayChange} {...shared} /></div>}
      {over && <Overview area={area} me={me.id} asked={over.asked} known={over.numbers} />}
      <div className="grid max-w-6xl items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid min-w-0 gap-6">
          {!over && proposals.length > 0 && <Proposals settingsNow={settingsNow} times={times} mayChange={mayChange} {...shared} />}
          <section aria-labelledby="changes-all" className="min-w-0">
            <h2 id="changes-all" tabIndex={-1} className="mb-2 scroll-mt-4 text-title">
              {t(isOfDone || !over ? 'changes.all' : over.asked.result === 'refused' ? 'changes.over.list.refused' : 'changes.over.list.outdated')}
            </h2>
            {(isLong || over) && (
              <ListForm values={{ search, name, ...(over && { result: over.asked.result }) }} from={before} found={list.data ? { count: changes.length, hasMore: list.data.next !== null, nothing } : null} send={t('runs.list.find')} onSend={go}>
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
                {over && (
                  <ListField label={t('changes.over.result')} className="min-w-0 basis-52 max-sm:basis-full">
                    <select name="result" defaultValue={over.asked.result} className={FIELD}>
                      <option value="">{t('changes.over.result.any')}</option>
                      {RESULTS.map((one) => <option key={one} value={one}>{t(RESULT_NAMES[one])}</option>)}
                    </select>
                  </ListField>
                )}
              </ListForm>
            )}
            {over && isOfDone && over.asked.result === '' && refused + outdated > 0 && (
              <p className="mb-3 flex flex-wrap items-center gap-2 text-label">
                {t('changes.over.notMade', { count: refused + outdated })}
                {([['refused', refused], ['outdated', outdated]] as const).filter(([, count]) => count > 0).map(([result, count]) => (
                  <button key={result} type="button" onClick={() => go({ result })} className={FILTER_PILL}>{t(`changes.over.only.${result}`, { count, number: numberIn(texts, count) })}</button>
                ))}
              </p>
            )}
            {!isOfDone ? <NotDoneList area={area.id} asked={over!.asked} /> : <KnownPart known={list} isSecond>
              {changes.length === 0 ? (
                <Notice>
                  {nothing}
                  {isOfTime && before === '' && <button type="button" onClick={() => go({ days: 'all' })} className="block min-h-8 underline underline-offset-2 pointer-coarse:min-h-11">{t('changes.over.time.all')}</button>}
                </Notice>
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
            </KnownPart>}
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
