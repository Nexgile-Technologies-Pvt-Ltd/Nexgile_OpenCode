/**
 * `areas/<area>/alerts`: who is told when agents fail, cost too much or get worse, and what was told (docs/agents/alerts.md). `?open=runs-fail`: with one of them beside
 * the list, `?new=yes`: with a new one. `alerts/<id>`: one time at which somebody was told, where the links of the messages lead. `alerts/told`: all of these times.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { type Open, openOf, pathTo } from '../alerts/asked.ts'
import { AlertFacts } from '../alerts/pages/AlertFacts.tsx'
import { ALERT_HEADING, AlertForm } from '../alerts/pages/AlertForm.tsx'
import { AlertList, type Changing } from '../alerts/pages/AlertList.tsx'
import { OneTold } from '../alerts/pages/OneTold.tsx'
import { Proposals } from '../alerts/pages/Proposals.tsx'
import { EverythingTold, ToldCard } from '../alerts/pages/ToldList.tsx'
import { type AlertsOfArea, ruleOf, whenTitle } from '../alerts/words.ts'
import type { TextKey, TextValues } from '../i18n/index.ts'
import { isWithoutSettings, NoSettingsHere } from '../new-parts/NoSettingsHere.tsx'
import { useSettings } from '../settings/pages/state.ts'
import { areaPath } from '../state/address.ts'
import { type Shown, useAnswer, useConsole, usePlace, useTexts, useWayOn } from '../state/console.tsx'
import { AreaClock } from '../ui/AreaClock.tsx'
import { Button } from '../ui/Button.tsx'
import { Link, LinkButton } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { MayCome, Page } from '../ui/Page.tsx'
import { Said } from '../ui/Voice.tsx'
import type { AreaOfMe, ConsolePageProps } from './index.ts'

type Known = Shown<AlertsOfArea>

export function Alerts({ area, me, rest: [id] }: ConsolePageProps) {
  usePlace()
  if (id === 'told') return <EverythingTold key={area.id} area={area} />
  return id === undefined ? <All key={area.id} area={area} me={me} /> : <OneTold key={`${area.id}/${id}`} area={area} me={me} id={id} />
}

function All({ area, me }: { area: AreaOfMe; me: { id: string } }) {
  const known = useAnswer('alerts.list', { params: { area: area.id } })
  return known.data?.canChange ? <Changeable area={area} me={me} known={known} /> : <Everything area={area} known={known} changing={null} ofSettings={null} />
}

/** Whoever changes an alert has to name its newest change. */
function Changeable({ area, me, known }: { area: AreaOfMe; me: { id: string }; known: Known }) {
  const { settings, proposals, known: ofSettings } = useSettings(area, me, () => undefined)
  const refresh = (): void => {
    void known.refresh()
    void ofSettings.refresh()
  }
  const ours = <T extends { name: string }>(all: readonly T[]): T[] => all.filter(({ name }) => name.startsWith('alerts.'))
  return <Everything area={area} known={known} changing={{ me: me.id, settings: ours(settings), proposals: ours(proposals), at: ofSettings.at, refresh }} ofSettings={ofSettings} />
}

/** `ofSettings`: until they are there, nobody knows which of the proposed alerts wait for a second person already. */
function Everything({ area, known, changing, ofSettings }: { area: AreaOfMe; known: Known; changing: Changing | null; ofSettings: Pick<Shown<unknown>, 'data' | 'error'> | null }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const { data } = known
  const asked = openOf(address.query())
  const open: Open = asked.kind === 'new' && changing === null ? { kind: 'nothing' } : asked
  /** What was done, and the address at which it is said: whoever goes on to another alert reads it no longer. */
  const [done, setDone] = useState<{ text: TextKey; values?: TextValues; at: string } | null>(null)
  const here = pathTo(area.id, open)
  const said = done?.at === here ? done : null
  const go = (to: Open): void => address.go(pathTo(area.id, to))
  const leadOn = useWayOn()
  const nowAt = useRef(here)
  nowAt.current = here
  /** After an answer: whoever has opened another one by then stays with it, and reads there what was done. */
  const goOn = (to: Open, text: TextKey): void => {
    const path = pathTo(area.id, to)
    setDone({ text, at: leadOn(path) ? path : nowAt.current })
  }
  const waiting = data && changing ? changing.proposals.filter(({ name }) => !data.alerts.some(({ alert }) => name === `alerts.${alert}`)).length : 0
  /** The proposals that somebody turns on at this moment. */
  const turning = useRef<readonly string[] | null>(null)
  const turnedOn = ({ made, waits }: { made: number; waits: number }): void => {
    // it is said once, also when the list and the answer both know it
    if (turning.current === null) return
    turning.current = null
    setDone(waits > 0 ? { text: 'alerts.said.proposals.wait', values: { count: waits }, at: here } : made > 0 ? { text: 'alerts.said.proposals', values: { count: made }, at: here } : { text: 'alerts.said.proposals.before', at: here })
  }
  const isKnown = !ofSettings || ofSettings.data !== undefined || Boolean(ofSettings.error)
  const hasProposals = changing !== null && data !== undefined && data.proposals.length > 0 && waiting === 0 && isKnown
  useEffect(() => {
    // the answer was lost, and their box goes away because they are on or wait
    if (hasProposals || !turning.current) return
    const those = turning.current
    const waits = those.filter((alert) => changing?.proposals.some(({ name }) => name === `alerts.${alert}`)).length
    turnedOn({ made: those.length - waits, waits })
  }, [hasProposals])
  const one = open.kind === 'alert' ? data?.alerts.find(({ alert }) => alert === open.alert) : undefined
  const removed = (alert: string): void => {
    // the list knew it before the answer came, and has said it
    if (seen.current === null) return
    if (seen.current === alert) seen.current = null
    goOn({ kind: 'nothing' }, 'alerts.said.removed')
  }
  // when the answer was lost, the list can know that it is gone before the dialog does, and the dialog goes away with the form
  const seen = useRef<string | null>(null)
  const isGone = data !== undefined && open.kind === 'alert' && !one && seen.current === open.alert
  const isMine = isGone && (changing?.settings.some(({ name, value, change }) => name === `alerts.${open.alert}` && value === null && change?.by.id === changing.me) ?? false)
  useEffect(() => {
    if (one) seen.current = one.alert
  }, [one?.alert])
  useEffect(() => {
    if (isMine) removed(seen.current!)
  }, [isMine])
  return (
    <Page
      title={t('alerts.title')}
      known={known}
      actions={
        changing &&
        open.kind !== 'new' && (
          <LinkButton look="main" to={pathTo(area.id, { kind: 'new' })}>
            <span aria-hidden>+</span> {t('alerts.new')}
          </LinkButton>
        )
      }
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t(data?.seesAll === false ? 'alerts.what.told' : 'alerts.what')}</p>
      {data && (
        <div className={open.kind === 'nothing' ? 'max-w-5xl space-y-6' : 'grid items-start gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] xl:grid-rows-[auto_1fr]'}>
          {data.seesAll && (
            <div className="min-w-0 space-y-4">
              <Said when={said} className="empty:hidden">
                {said && <Notice kind="good">{t(said.text, said.values)}</Notice>}
              </Said>
              {isWithoutSettings(area) ? <NoSettingsHere area={area} /> : data.locked && <Notice>{t('alerts.locked.all')}</Notice>}
              {ofSettings && <MayCome known={ofSettings} />}
              {waiting > 0 && (
                <Notice>
                  {t('alerts.waiting', { count: waiting })}{' '}
                  <Link to={areaPath(area.id, 'changes')} className="font-medium underline underline-offset-2">
                    {t('alerts.toChanges')}
                  </Link>
                </Notice>
              )}
              {data.alerts.length > 0 ? (
                <AlertList area={area.id} data={data} open={open} changing={changing} />
              ) : (
                (changing === null || data.proposals.length === 0) && <p className="text-label">{t(changing ? 'alerts.none' : 'alerts.none.see')}</p>
              )}
              {changing && hasProposals && (
                <Proposals
                  area={area.id}
                  all={data}
                  changing={changing}
                  onSending={(alerts) => {
                    turning.current = alerts
                  }}
                  onDone={({ made, waits }) => turnedOn({ made: made.length, waits: waits.length })}
                />
              )}
            </div>
          )}
          {open.kind !== 'nothing' && (
            <Box
              key={open.kind === 'new' ? '' : open.alert}
              title={open.kind === 'new' ? t('alerts.new') : one ? undefined : t('alerts.isGone')}
              one={one}
              close={() => go({ kind: 'nothing' })}
            >
              {open.kind === 'alert' && !one ? null : changing && !(one?.locked ?? false) ? (
                <AlertForm
                  area={area}
                  all={data}
                  one={one ?? null}
                  changing={changing}
                  onSaved={(text, alert) => {
                    const next: Open = open.kind !== 'new' ? open : text === 'alerts.said.waits' ? { kind: 'nothing' } : { kind: 'alert', alert }
                    if (open.kind === 'new') goOn(next, text)
                    else setDone({ text, at: pathTo(area.id, next) })
                  }}
                  onRemoved={() => removed(one!.alert)}
                />
              ) : (
                one && <AlertFacts area={area} one={one} />
              )}
            </Box>
          )}
          <div className={open.kind === 'nothing' ? '' : 'min-w-0 xl:col-start-1'}>
            <ToldCard area={area.id} seesAll={data.seesAll} />
          </div>
        </div>
      )}
      <AreaClock timeZone={data?.timeZone} />
    </Page>
  )
}

/** The box beside the list, and on a narrow page below it. */
function Box({ title, one, close, children }: { title: string | undefined; one: AlertsOfArea['alerts'][number] | undefined; close(): void; children: ReactNode }) {
  const texts = useTexts()
  const { address } = useConsole()
  const heading = useRef<HTMLHeadingElement>(null)
  // whoever opens it from the list goes on in it. Whoever comes by a link begins at the top of the page
  useEffect(() => {
    if (address.hasMoved) heading.current?.focus()
  }, [])
  return (
    <section aria-labelledby={ALERT_HEADING} className="min-w-0 rounded-lg border bg-paper p-4 xl:col-start-2 xl:row-span-2 xl:row-start-1">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <h2 ref={heading} tabIndex={-1} id={ALERT_HEADING} className="min-w-0 flex-1 text-title wrap-anywhere">
          {title ?? whenTitle(texts, ruleOf(one!).when)}
        </h2>
        <Button onClick={close}>{texts.t('alerts.close')}</Button>
      </div>
      {children}
    </section>
  )
}
