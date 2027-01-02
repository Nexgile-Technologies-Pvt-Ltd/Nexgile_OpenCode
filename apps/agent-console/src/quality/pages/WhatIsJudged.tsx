/** `areas/<area>/quality/judged`: whose work is judged, by whom, how much of it and for how much money. An administrator with the part `settings` changes it. */
import { useId } from 'react'
import { dollarsIn } from '../../agents/words.ts'
import { isWithoutSettings, NoSettingsHere } from '../../new-parts/NoSettingsHere.tsx'
import { type ConsolePageProps, maySee } from '../../pages/index.ts'
import { waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { areaPath } from '../../state/address.ts'
import { EVERY_MS, type Shown, useAnswer, useTexts } from '../../state/console.tsx'
import type { Answer } from '../../api/client.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { sampleRows, shareText } from '../kinds.ts'
import { scoreIn } from '../results.ts'
import { type AgentScore, agentName, howBad, keyOf, sayValue } from '../words.ts'
import { ChangeEntry, type EntryScore, type EntrySettings, NewEntry, settingOf, TakeAway } from './EntryDialogs.tsx'
import { kindText } from './SampleCard.tsx'

type Scores = Shown<Answer<'quality.list'>>

export function WhatIsJudged(props: ConsolePageProps) {
  const known = useAnswer('quality.list', { params: { area: props.area.id }, query: { judges: 'true' } }, { every: EVERY_MS })
  const { roles, features } = props.area
  return features?.includes('settings') && maySee({ needs: 'settings.set' }, roles) ? <WithSettings {...props} known={known} /> : <Entries {...props} known={known} settings={null} />
}

/** Whoever changes an entry has to name its newest change. */
function WithSettings({ known, ...props }: ConsolePageProps & { known: Scores }) {
  const { known: ofSettings, settings, shared } = useSettings(props.area, props.me, () => void known.refresh())
  const isOurs = ({ name }: { name: string }): boolean => name.startsWith('quality.')
  return <Entries {...props} known={known} settings={ofSettings.data ? { ...shared, settings: settings.filter(isOurs), proposals: shared.proposals.filter(isOurs) } : null} waits={!ofSettings.data} comes={!ofSettings.data && !ofSettings.error} />
}

/** `waits`: this person may change them, and what stands in the settings has not come. `comes`: it is on its way, and brings the buttons of each entry. */
function Entries({ area, known, settings, waits = false, comes = false }: ConsolePageProps & { known: Scores; settings: EntrySettings | null; waits?: boolean; comes?: boolean }) {
  const texts = useTexts()
  const { t } = texts
  // what a judge costs is worked out from the words of the package, so it is asked once for the page
  const choices = useAnswer('quality.choices', { params: { area: area.id } }, { every: 10 * 60_000 })
  const { data } = known
  const all = data?.agents ?? []
  const judged = all.filter((one): one is EntryScore => one.id !== null && one.money !== null)
  const areNew = settings?.proposals.filter(({ name }) => !judged.some(({ id }) => name === settingOf(id))).length ?? 0
  const mayChange = settings !== null && data !== undefined && !data.locked
  return (
    <Page
      title={t('quality.judged')}
      known={known}
      above={
        <p className="mb-3 text-label">
          <Link to={areaPath(area.id, 'quality')} className="underline underline-offset-2">
            {t('quality.back')}
          </Link>
        </p>
      }
      actions={mayChange && <NewEntry {...settings} choices={choices} judged={judged.map(keyOf)} isTwo={data.twoPeople} />}
    >
      {data && (
        <div className="max-w-4xl space-y-6">
          <ul className="list-disc space-y-1 ps-5 text-secondary">
            <li>{t('quality.rule.sample')}</li>
            <li>{t('quality.rule.always')}</li>
            <li>{t('quality.rule.model')}</li>
            <li>{t('quality.rule.apart')}</li>
          </ul>
          {areNew > 0 && (
            <p className="text-label">
              <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
                {t('quality.new.waits', { count: areNew })}
              </Link>
            </p>
          )}
          {judged.length === 0 ? (
            <Notice title={t('quality.none')} data-tour-at={mayChange ? 'first-judged' : 'none-judged'}>
              {!waits && <p>{t(mayChange ? 'quality.judged.none.you' : 'quality.judged.none.other')}</p>}
            </Notice>
          ) : (
            <ul data-tour-at="judged" className="space-y-4">
              {judged.map((one) => (
                <Entry key={one.id} area={area.id} one={one} name={agentName(texts, one, all)} settings={settings} comes={comes} choices={choices} />
              ))}
            </ul>
          )}
          {isWithoutSettings(area) ? <NoSettingsHere area={area} /> : !area.features?.includes('settings') && <p className="text-label text-secondary">{t('quality.judged.fileOnly')}</p>}
        </div>
      )}
    </Page>
  )
}

interface EntryProps {
  area: string
  one: EntryScore
  name: string
  settings: EntrySettings | null
  comes: boolean
  choices: Shown<Answer<'quality.choices'>>
}

function Entry({ area, one, name, settings, comes, choices }: EntryProps) {
  const texts = useTexts()
  const { t, language } = texts
  const head = useId()
  const { id, money, locked, agentTitle, spentToday, fitting } = one
  const ofSettings = settings?.settings.find((other) => other.name === settingOf(id))
  const waits = settings?.proposals.some((other) => other.name === settingOf(id)) ?? false
  /** As the form knows them: with what each of them begins with. */
  const missing = choices.data?.agents.find((other) => keyOf(other) === keyOf(one))?.judges.filter((judge) => fitting.some((other) => other.id === judge.id)) ?? []
  return (
    <li data-entry={id} className="rounded-lg border bg-paper px-4 py-3.5">
      <h2 id={head} className="text-label-lg font-semibold wrap-anywhere">{name}</h2>
      {agentTitle === null && <p className="text-label text-secondary">{t('quality.entry.gone')}</p>}
      <Samples one={one} />
      <p className="mt-2 text-label">{t('quality.entry.money.of', { money: dollarsIn(language, money ?? '0'), today: dollarsIn(language, spentToday) })}</p>
      {locked && <p className="mt-3 text-label text-secondary">{t('quality.entry.locked')}</p>}
      {!locked && ofSettings?.from === 'file' && <p className="mt-3 text-label text-secondary">{t('quality.entry.ofFile')}</p>}
      {waits && settings && (
        <p id={waitsId(settingOf(id))} className="mt-3 text-label">
          {t('changes.waits')}{' '}
          <Link to={areaPath(area, 'changes')} aria-describedby={head} className="underline underline-offset-2">
            {t('quality.toChanges')}
          </Link>
        </p>
      )}
      {fitting.length > 0 && (
        <div data-fitting className="mt-3 rounded-lg bg-sunken px-3 py-2 text-label">
          <p>{t('quality.fitting', { count: fitting.length, names: new Intl.ListFormat(language).format(fitting.map(({ title }) => t('runs.quoted', { text: visible(title) }))) })}</p>
          {settings && ofSettings && !locked && missing.length > 0 && (
            <div className="mt-2">
              <ChangeEntry of={head} one={one} name={name} setting={ofSettings} rest={settings} choices={choices} adding={missing} />
            </div>
          )}
        </div>
      )}
      {comes && !locked && <div data-answer-waits="" />}
      {settings && ofSettings && !locked && (
        <div className="mt-3 flex flex-wrap gap-2">
          <ChangeEntry of={head} one={one} name={name} setting={ofSettings} rest={settings} choices={choices} />
          {ofSettings.from === 'console' && <TakeAway of={head} one={one} name={name} setting={ofSettings} rest={settings} />}
        </div>
      )}
    </li>
  )
}

/** One line for each kind of its work, also for what is not judged: nobody has to guess it. */
function Samples({ one }: { one: EntryScore }) {
  const texts = useTexts()
  const { t, language } = texts
  const columns = [{ id: 'kind', name: t('quality.samples.kind'), className: 'w-36' }, { id: 'judges', name: t('quality.entry.judges') }, { id: 'sample', name: t('quality.samples.sample'), className: 'w-44' }, { id: 'most', name: t('quality.samples.most'), className: 'w-32' }, { id: 'warn', name: t('quality.entry.warn'), className: 'w-28' }]
  return (
    <Table label={t('quality.judged')} look="many" isInCard columns={columns}>
      {sampleRows(one).map(({ sample, ...row }) => (
        <Row key={row.kind}>
          <RowName>{kindText(t, row)}</RowName>
          <Cell of="judges">
            {sample?.judges ? (
              <ul>
                {sample.judges.map((judge) => (
                  <li key={judge.id}>
                    {visible(judge.title)} <span className="text-secondary">· {t('quality.severity', { what: howBad(texts, judge) })}</span>
                    {judge.values && <span className="block text-secondary wrap-anywhere">{t('quality.values.here', { what: visible(Object.entries(judge.values).map(([name, value]) => `${name} ${sayValue(texts, value)}`).join(', ')) })}</span>}
                  </li>
                ))}
              </ul>
            ) : null}
          </Cell>
          <Cell of="sample">
            {sample === null ? <span className="text-secondary">{t('quality.samples.none')}</span> : shareText(texts, sample)}
            {(sample?.only === 'changes' || sample?.only === 'failed') && <span className="block text-secondary">{t(`quality.samples.${sample.only}`)}</span>}
          </Cell>
          <Cell of="most">
            {sample && t('quality.samples.aDay', { count: sample.atMost })}
            {sample?.money && <span className="block">{t('quality.samples.moneyADay', { money: dollarsIn(language, sample.money) })}</span>}
          </Cell>
          <Cell of="warn">{sample && (sample.warnUnder === null ? t('quality.entry.warnShort.release') : t('quality.entry.warnShort.under', { limit: scoreIn(language, sample.warnUnder) }))}</Cell>
        </Row>
      ))}
    </Table>
  )
}
