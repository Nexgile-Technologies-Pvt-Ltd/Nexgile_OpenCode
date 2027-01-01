/** What was told: when, what was wrong, whom it has reached, and who looks after it. A card with the last days, and a page with everything that is kept. */
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { type AskedTold, pathToTold, STATES, toldAsked, toldQuery } from '../asked.ts'
import { foundTitle, reachedOf, stateOfTold, type Told, whenIn } from '../words.ts'

const DAYS = 7
/** On the card. The page behind it has the others. */
const FEW = 10

/** `seesAll`: false for whoever sees only that of which they were told. */
export function ToldCard({ area, seesAll }: { area: string; seesAll: boolean }) {
  const { t } = useTexts()
  const known = useAnswer('alerts.told', { params: { area }, query: { days: DAYS, limit: FEW } })
  const { data } = known
  return (
    <section aria-labelledby="told" className="min-w-0">
      <h2 id="told" className="mb-2 text-label-lg font-semibold">
        {t(seesAll ? 'alerts.told' : 'alerts.told.mine', { count: DAYS })}
      </h2>
      <KnownPart known={known} isSecond>
        {data && (data.entries.length === 0 ? <p className="text-label">{t(seesAll ? 'alerts.told.none' : 'alerts.told.mine.none')}</p> : <ToldTable area={area} entries={data.entries} timeZone={data.timeZone} label={t('alerts.told', { count: DAYS })} />)}
        <div className="mt-3">
          <LinkButton to={pathToTold(area)}>{t('alerts.told.all')}</LinkButton>
        </div>
      </KnownPart>
    </section>
  )
}

export function ToldTable({ area, entries, timeZone, label }: { area: string; entries: readonly Told[]; timeZone: string; label: string }) {
  const texts = useTexts()
  const { t } = texts
  const now = useNow()
  return (
    <>
      <Table
        label={label}
        columns={[
          { id: 'at', name: t('alerts.column.at'), className: 'w-[17%]' },
          { id: 'what', name: t('alerts.column.what'), className: 'w-[33%]' },
          { id: 'reached', name: t('alerts.column.reached') },
          { id: 'state', name: t('alerts.column.state'), isUnseen: true, className: 'w-[21%]' },
        ]}
      >
        {entries.map((one) => {
          const state = stateOfTold(texts, one)
          return (
            <Row key={one.id} data-told={one.id}>
              <Cell of="at">{whenIn(texts, one.openedAt, now, timeZone)}</Cell>
              <RowName>
                <Link to={areaPath(area, 'alerts', one.id)} className="font-medium underline underline-offset-2 hover:no-underline">
                  {foundTitle(texts, one, timeZone)}
                </Link>
              </RowName>
              <Cell of="reached">
                {reachedOf(texts, one.messages).map(({ text, tone }) => (
                  <span key={text} className={`block @max-xl:inline @max-xl:after:content-['._'] @max-xl:last:after:content-none ${tone === 'bad' ? 'font-medium text-destructive' : ''}`}>
                    {text}
                  </span>
                ))}
              </Cell>
              <Cell className="@max-xl:mt-1">
                <Pill tone={state.tone}>{state.text}</Pill>
              </Cell>
            </Row>
          )
        })}
      </Table>
    </>
  )
}

/** `alerts/told`: the last ninety days, with a search. */
export function EverythingTold({ area: { id: area } }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const asked = toldAsked(address.query())
  const known = useAnswer('alerts.told', { params: { area }, query: toldQuery(asked) })
  const { data } = known
  // the names to choose from. Whoever sees only what they were told has none
  const names = useAnswer('alerts.list', { params: { area } }).data?.alerts.map(({ alert }) => alert) ?? []
  const go = (to: Partial<AskedTold>): void => address.go(pathToTold(area, to))
  const nothing = nothingOn(t, asked.after, t(asked.search + asked.alert + asked.state === '' ? 'alerts.told.none.ever' : 'alerts.told.nothing'))
  return (
    <Page title={t('alerts.told.title')} known={known} above={<BackToAlerts area={area} />}>
      <section aria-labelledby="everything" className="max-w-6xl">
        <h2 id="everything" className="sr-only">
          {t('alerts.told.title')}
        </h2>
        <p className="mb-4 max-w-3xl text-label text-secondary">{t('alerts.told.kept')}</p>
        <ListForm
          values={{ search: asked.search, alert: asked.alert, state: asked.state }}
          from={asked.after}
          found={data ? { count: data.entries.length, hasMore: data.next !== null, nothing } : null}
          send={t('runs.list.find')}
          onSend={(to) => go(to)}
        >
          <ListField label={t('alerts.told.search')} className="min-w-0 flex-1 basis-56">
            <input name="search" type="search" maxLength={200} autoComplete="off" className={FIELD} />
          </ListField>
          {(names.length > 0 || asked.alert !== '') && (
            <ListField label={t('alerts.told.alert')} className="min-w-0 basis-52">
              <select name="alert" className={FIELD}>
                <option value="">{t('alerts.told.alert.any')}</option>
                {[...new Set([...names, ...(asked.alert === '' ? [] : [asked.alert])])].map((one) => (
                  <option key={one} value={one}>
                    {visible(one)}
                  </option>
                ))}
              </select>
            </ListField>
          )}
          <ListField label={t('alerts.column.state')} className="basis-40">
            <select name="state" className={FIELD}>
              <option value="">{t('alerts.told.state.any')}</option>
              {STATES.map((one) => (
                <option key={one} value={one}>
                  {t(`alerts.told.state.${one}`)}
                </option>
              ))}
            </select>
          </ListField>
        </ListForm>
        {data && (data.entries.length === 0 ? <Notice>{nothing}</Notice> : <ToldTable area={area} entries={data.entries} timeZone={data.timeZone} label={t('alerts.told.title')} />)}
        <ListPages
          label={t('alerts.told.pages')}
          back={asked.after ? { text: t('agents.releases.newest'), go: () => go({ ...asked, after: '' }) } : null}
          on={data?.next ? { text: t('agents.releases.older'), go: () => go({ ...asked, after: data.next! }) } : null}
        />
        {data && data.entries.length > 0 && <AreaClock timeZone={data.timeZone} />}
      </section>
    </Page>
  )
}

export function BackToAlerts({ area }: { area: string }) {
  const { t } = useTexts()
  return (
    <p className="mb-3">
      <Link to={areaPath(area, 'alerts')} className="text-label text-link underline underline-offset-2 hover:no-underline">
        {t('alerts.back')}
      </Link>
    </p>
  )
}
