/** `areas/<area>/quality/judged`: whose work is judged, by whom, how much of it and for how much money. An administrator with the part `settings` changes it. */
import type { ReactNode } from 'react'
import { dollarsIn } from '../../agents/words.ts'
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
import { type AgentScore, agentName, howBad, keyOf, scoreIn } from '../words.ts'
import { ChangeEntry, type EntrySettings, NewEntry, settingOf, TakeAway } from './EntryDialogs.tsx'

type Scores = Shown<Answer<'quality.list'>>

export function WhatIsJudged(props: ConsolePageProps) {
  const known = useAnswer('quality.list', { params: { area: props.area.id } }, { every: EVERY_MS })
  const { roles, features } = props.area
  return features?.includes('settings') && maySee({ needs: 'settings.set' }, roles) ? <WithSettings {...props} known={known} /> : <Entries {...props} known={known} settings={null} />
}

/** Whoever changes an entry has to name its newest change. */
function WithSettings({ known, ...props }: ConsolePageProps & { known: Scores }) {
  const { known: ofSettings, settings, shared } = useSettings(props.area, props.me, () => void known.refresh())
  const isOurs = ({ name }: { name: string }): boolean => name.startsWith('quality.')
  return <Entries {...props} known={known} settings={ofSettings.data ? { ...shared, settings: settings.filter(isOurs), proposals: shared.proposals.filter(isOurs) } : null} />
}

function Entries({ area, known, settings }: ConsolePageProps & { known: Scores; settings: EntrySettings | null }) {
  const texts = useTexts()
  const { t } = texts
  // what a judge costs is worked out from the words of the package, so it is asked once for the page
  const choices = useAnswer('quality.choices', { params: { area: area.id } }, { every: 10 * 60_000 })
  const { data } = known
  const all = data?.agents ?? []
  const judged = all.filter((one): one is AgentScore & { id: string; setting: NonNullable<AgentScore['setting']> } => one.id !== null && one.setting !== null)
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
              <p>{t(mayChange ? 'quality.judged.none.you' : 'quality.judged.none.other')}</p>
            </Notice>
          ) : (
            <ul data-tour-at="judged" className="space-y-4">
              {judged.map((one) => (
                <Entry key={one.id} area={area.id} one={one} name={agentName(texts, one, all)} settings={settings} choices={choices} />
              ))}
            </ul>
          )}
          {!area.features?.includes('settings') && <p className="text-label text-secondary">{t('quality.judged.fileOnly')}</p>}
        </div>
      )}
    </Page>
  )
}

interface EntryProps {
  area: string
  one: AgentScore & { id: string; setting: NonNullable<AgentScore['setting']> }
  name: string
  settings: EntrySettings | null
  choices: Shown<Answer<'quality.choices'>>
}

function Entry({ area, one, name, settings, choices }: EntryProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { id, setting, locked, agentTitle, spentToday, fitting } = one
  const { judges, percent, atLeast, atMost, money, warnUnder } = setting
  const ofSettings = settings?.settings.find((other) => other.name === settingOf(id))
  const waits = settings?.proposals.some((other) => other.name === settingOf(id)) ?? false
  /** As the form knows them: with what each of them begins with. */
  const missing = choices.data?.agents.find((other) => keyOf(other) === keyOf(one))?.judges.filter((judge) => fitting.some((other) => other.id === judge.id)) ?? []
  const share = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 2 }).format(percent / 100)
  return (
    <li data-entry={id} className="rounded-lg border bg-paper px-4 py-3.5">
      <h2 className="text-label-lg font-semibold wrap-anywhere">{name}</h2>
      {agentTitle === null && <p className="text-label text-secondary">{t('quality.entry.gone')}</p>}
      <dl className="mt-2 grid gap-x-6 gap-y-2 text-label sm:grid-cols-2">
        <Fact name={t('quality.entry.judges')} className="sm:col-span-2">
          <ul>
            {judges.map((judge) => (
              <li key={judge.id}>
                {visible(judge.title)} <span className="text-secondary">· {t('quality.severity', { what: howBad(texts, judge) })}</span>
              </li>
            ))}
          </ul>
        </Fact>
        <Fact name={t('quality.entry.runs')}>{percent === 0 && atLeast === 0 ? t('quality.entry.onlyMarked', { most: atMost.toLocaleString(language) }) : t('quality.entry.sample', { share, least: atLeast.toLocaleString(language), most: atMost.toLocaleString(language) })}</Fact>
        <Fact name={t('quality.entry.money')}>{t('quality.entry.money.of', { money: dollarsIn(language, money), today: dollarsIn(language, spentToday) })}</Fact>
        <Fact name={t('quality.entry.warn')}>{warnUnder === null ? t('quality.entry.warn.release') : t('quality.entry.warn.under', { limit: scoreIn(language, warnUnder) })}</Fact>
      </dl>
      {locked && <p className="mt-3 text-label text-secondary">{t('quality.entry.locked')}</p>}
      {!locked && ofSettings?.from === 'file' && <p className="mt-3 text-label text-secondary">{t('quality.entry.ofFile')}</p>}
      {waits && settings && (
        <p id={waitsId(settingOf(id))} className="mt-3 text-label">
          {t('changes.waits')}{' '}
          <Link to={areaPath(area, 'changes')} className="underline underline-offset-2">
            {t('quality.toChanges')}
          </Link>
        </p>
      )}
      {fitting.length > 0 && (
        <div data-fitting className="mt-3 rounded-lg bg-sunken px-3 py-2 text-label">
          <p>{t('quality.fitting', { count: fitting.length, names: new Intl.ListFormat(language).format(fitting.map(({ title }) => t('runs.quoted', { text: visible(title) }))) })}</p>
          {settings && ofSettings && !locked && missing.length > 0 && (
            <div className="mt-2">
              <ChangeEntry one={one} name={name} setting={ofSettings} rest={settings} choices={choices} adding={missing} />
            </div>
          )}
        </div>
      )}
      {settings && ofSettings && !locked && (
        <div className="mt-3 flex flex-wrap gap-2">
          <ChangeEntry one={one} name={name} setting={ofSettings} rest={settings} choices={choices} />
          {ofSettings.from === 'console' && <TakeAway one={one} name={name} setting={ofSettings} rest={settings} />}
        </div>
      )}
    </li>
  )
}

const Fact = ({ name, className = '', children }: { name: string; className?: string; children: ReactNode }) => (
  <div className={`min-w-0 ${className}`}>
    <dt className="text-secondary">{name}</dt>
    <dd className="wrap-anywhere">{children}</dd>
  </div>
)
