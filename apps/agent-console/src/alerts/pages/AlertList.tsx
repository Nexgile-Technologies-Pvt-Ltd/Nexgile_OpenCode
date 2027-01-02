/** The alerts of an area: what each asks, whom it tells and when that was the last time, with the switch of each. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { LookFor } from '@nexgile/ui/look-for'
import { type ReactNode, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { waitsId } from '../../settings/pages/SettingButtons.tsx'
import type { Proposal, Setting } from '../../settings/words.ts'
import { areaPath } from '../../state/address.ts'
import { useConsole, useNow, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { useOpensLater } from '../../ui/opens-later.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Asking } from '../../ui/ReasonDialog.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { type Open, pathTo, pathToTold } from '../asked.ts'
import { type Alert, type AlertsOfArea, between, ruleOf, shortAbout, tellWords, whenIn, whenMore, whenTitle } from '../words.ts'
import { WhyNot } from './WhyNot.tsx'

/** What an administrator needs to change an alert: what holds, and who has changed it. */
export interface Changing {
  me: string
  settings: readonly Setting[]
  proposals: readonly Proposal[]
  at: number | null
  refresh(): void
}
export const settingOf = (alert: string): string => `alerts.${alert}`
/** Whether a change of mine with this reason is there now: after its answer got lost. */
export const isThere = ({ me, settings, proposals }: Changing, alert: string, reason: string, replaced: number | null): 'changed' | 'waits' | null => {
  const change = settings.find(({ name }) => name === settingOf(alert))?.change
  if (change && change.number > (replaced ?? 0) && change.by.id === me && change.reason === reason) return 'changed'
  return proposals.some((one) => one.name === settingOf(alert) && one.by.id === me && one.reason === reason) ? 'waits' : null
}

/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 12

interface AlertListProps {
  area: string
  data: AlertsOfArea
  open: Open
  /** Null: this person changes no alert. */
  changing: Changing | null
}

export function AlertList({ area, data, open, changing }: AlertListProps) {
  const texts = useTexts()
  const { t } = texts
  const [search, setSearch] = useState('')
  const { alerts, timeZone } = data
  const words = lookedFor(search.trim())
  const named = alerts.map((one) => ({ one, text: lookedFor(`${one.alert} ${whenTitle(texts, ruleOf(one).when)} ${whenMore(texts, ruleOf(one), one.titles)} ${tellWords(texts, ruleOf(one).tell).join(' ')}`) }))
  const found = named.filter(({ text }) => text.includes(words)).map(({ one }) => one)
  useHeard(() => (words === '' ? '' : t('alerts.list.found', { count: found.length })), { when: words })
  return (
    <>
      {alerts.length > FEW && (
        <label className="mb-3 block max-w-xs text-label">
          <span className="mb-1 block text-secondary">{t('alerts.search')}</span>
          <LookFor value={search} onLook={setSearch} className={FIELD} />
        </label>
      )}
      {found.length === 0 ? (
        <p className="text-label">{t('alerts.list.found', { count: 0 })}</p>
      ) : (
        <Table
          label={t('alerts.title')}
          columns={[
            { id: 'on', name: t('alerts.column.on'), isUnseen: true, className: 'w-14' },
            { id: 'when', name: t('alerts.column.when'), className: 'w-[40%]' },
            { id: 'tells', name: t('alerts.column.tells') },
            { id: 'last', name: t('alerts.column.last'), className: 'w-[23%]' },
          ]}
        >
          {found.map((one) => (
            <OneAlert key={one.alert} area={area} one={one} timeZone={timeZone} isOpen={open.kind === 'alert' && open.alert === one.alert} changing={changing} />
          ))}
        </Table>
      )}
    </>
  )
}

function OneAlert({ area, one, timeZone, isOpen, changing }: { area: string; one: Alert; timeZone: string; isOpen: boolean; changing: Changing | null }) {
  const texts = useTexts()
  const { t } = texts
  const { alert } = one
  const rule = ruleOf(one)
  const title = whenTitle(texts, rule.when)
  const more = whenMore(texts, rule, one.titles)
  const waits = changing?.proposals.some(({ name }) => name === settingOf(alert)) ?? false
  const lacks = rule.tell.filter((_, place) => one.secrets[place]?.state === 'missing').length
  return (
    <Row data-alert={alert}>
      <Cell className="@max-xl:float-end @max-xl:ms-3">{changing && !one.locked ? <OnOff area={area} one={one} title={title} waits={waits} changing={changing} /> : <Pill>{t(rule.on ? 'alerts.on' : 'alerts.off')}</Pill>}</Cell>
      <RowName>
        <Link to={pathTo(area, { kind: 'alert', alert })} aria-current={isOpen ? 'true' : undefined} className={`text-label underline underline-offset-2 hover:no-underline ${isOpen ? 'font-semibold' : 'font-medium'}`}>
          {title}
        </Link>
        {more !== '' && <span className="block text-secondary">{more}</span>}
        {one.isGone && <Bad>{t(goneText(rule.when))}</Bad>}
        {lacks > 0 && <Bad>{t('alerts.lacks', { count: lacks })}</Bad>}
        {one.isFailing && (
          <Bad>
            {t('alerts.failing')}{' '}
            <Link to={areaPath(area, 'problems')} className="underline underline-offset-2">
              {t('alerts.to.problems')}
            </Link>
          </Bad>
        )}
        {waits && (
          <span id={waitsId(settingOf(alert))} className="block text-secondary">
            {t('changes.waits')}{' '}
            <Link to={areaPath(area, 'changes')} className="underline underline-offset-2">
              {t('alerts.toChanges')}
            </Link>
          </span>
        )}
      </RowName>
      <Cell of="tells">
        {tellWords(texts, rule.tell).map((words) => (
          <span key={words} className="block @max-xl:inline @max-xl:after:content-['._'] @max-xl:last:after:content-none">
            {words}
          </span>
        ))}
      </Cell>
      <Cell of="last">
        <LastTime area={area} one={one} timeZone={timeZone} />
      </Cell>
    </Row>
  )
}

const goneText = (when: ReturnType<typeof ruleOf>['when']) => (when.kind === 'budget' ? 'alerts.gone.budget' : when.kind === 'connection_away' ? 'alerts.gone.connection' : 'agent' in when && when.agent !== undefined ? 'alerts.gone.agent' : 'alerts.gone.package')

const Bad = ({ children }: { children: ReactNode }) => <span className="mt-0.5 block font-medium text-destructive">{children}</span>

/** What there is a cause for now, else when it was the last time and how long. */
function LastTime({ area, one: { alert, last, now }, timeZone }: { area: string; one: Alert; timeZone: string }) {
  const texts = useTexts()
  const { t } = texts
  const today = useNow()
  const [first, ...more] = now
  if (first) {
    const about = shortAbout(first.about)
    const words = more.length > 0 ? t('alerts.now.count', { count: now.length }) : about === null ? t('alerts.state.now') : t('alerts.now.about', { about })
    return (
      <Link to={more.length > 0 ? pathToTold(area, { alert, state: 'now' }) : areaPath(area, 'alerts', first.id)} className="underline-offset-2 hover:underline">
        <Pill tone="bad">{words}</Pill>
        {now.every(({ isTaken }) => isTaken) && <span className="mt-0.5 block text-secondary">{t('alerts.now.taken')}</span>}
      </Link>
    )
  }
  if (last === null) return <span className="text-secondary">{t('alerts.never')}</span>
  return (
    <Link to={areaPath(area, 'alerts', last.id)} className="text-link underline underline-offset-2 hover:no-underline">
      {whenIn(texts, last.openedAt, today, timeZone)}
      {last.overAt !== null && ` · ${between(texts, last.since, last.overAt)}`}
    </Link>
  )
}

/** The switch asks for a reason first, like every change of a setting. */
function OnOff({ area, one, title, waits, changing }: { area: string; one: Alert; title: string; waits: boolean; changing: Changing }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const { alert, change } = one
  const rule = ruleOf(one)
  const [asks, setAsks] = useState<{ on: boolean } | null>(null)
  const opens = useOpensLater<boolean>((on) => {
    if (!waits && rule.on !== on) setAsks({ on })
  })
  /** The number of the change that the one on its way replaces. */
  const sent = useRef<number | null>(null)
  const done = useRef<Answer<'alerts.save'>['state']>('changed')
  const said = (on: boolean): string => t(done.current === 'waits' ? 'changes.said.waits' : on ? 'alerts.said.on' : 'alerts.said.off', { title })
  return (
    <>
      <label className="inline-flex min-h-6 items-center gap-2 pointer-coarse:min-h-11">
        <Switch
          isOn={rule.on}
          aria-disabled={waits || undefined}
          aria-describedby={waits ? waitsId(settingOf(alert)) : undefined}
          onTurn={opens.press}
        />
        <span className="sr-only">{t('alerts.switch', { title })}</span>
      </label>
      {asks && (
        <Asking
          look="main"
          title={t(asks.on ? 'alerts.turnOn.title' : 'alerts.turnOff.title', { title })}
          confirm={t(asks.on ? 'alerts.turnOn.now' : 'alerts.turnOff.now')}
          reasonLabel={t('changes.reason')}
          send={async (reason) => {
            sent.current = change
            done.current = (await client('alerts.save', { params: { area, alert }, body: { rule: { ...rule, on: asks.on }, replaces: change, reason } })).state
          }}
          failed={(failure) => <WhyNot failure={failure} />}
          refresh={changing.refresh}
          at={changing.at}
          hasArrived={({ reason }) => {
            const state = isThere(changing, alert, reason, sent.current)
            if (state) done.current = state
            return state !== null
          }}
          said={() => said(asks.on)}
          onDone={changing.refresh}
          close={() => setAsks(null)}
        >
          <ul className="list-disc space-y-1 ps-5 text-label">
            <li>{t(asks.on ? 'alerts.turnOn.more' : 'alerts.turnOff.more')}</li>
            {one.twoPeople && <li>{t('changes.rule.second')}</li>}
          </ul>
        </Asking>
      )}
    </>
  )
}
