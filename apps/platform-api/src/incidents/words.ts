/**
 * What the incidents say outside the app (AUT-6): the short messages for a channel, and what a thread is told. English, like all that Nexgile writes into other
 * systems. Pure. Every word that an agent or an alarm wrote goes through `toldWords`, which hides secrets, data about people and the addresses of servers.
 */
import type { IncidentReport, IncidentWhy } from '@nexgile/platform-client'
import { cut, openLink, type OpenPlaces, toldWords } from './clean.ts'
import type { EventRow, IncidentDbRow, Told } from './store.ts'

const WHY: Readonly<Record<IncidentWhy, string>> = {
  no_person: 'the person whom the agent works for is gone. Somebody has to set it up again',
  no_right: 'the person whom the agent works for may not start work in its workspace any more',
  no_workspace: 'its workspace is gone',
  no_repository: 'its repository is no longer connected, or not in its workspace',
  switched_off: 'work from outside the app is switched off',
  budget: 'the budget for AI of today is used up',
  too_many: 'too much other work waits',
  suspended: 'the organisation is suspended',
  not_started: 'its workspace could not start the work',
  address_refused: 'the channel did not take the message',
  address_gone: 'the channel is gone',
  address_away: 'the channel gave no answer',
  channel_gone: 'the channel is gone',
  over_before: 'it was over before the agent began',
  day_full: 'the agent looked into as many incidents today as it may',
  paused: 'the automations of the organisation are paused',
  agent_off: 'the agent is switched off',
  agent_gone: 'the agent was removed',
  stopped: 'somebody stopped it',
  no_report: 'it ended without one',
  thread_failed: 'an error ended it',
  thread_budget: 'it reached its budget',
}
export const whyWords = (why: IncidentWhy | null): string => WHY[why ?? 'thread_failed']

/** "3:02", with the day when it is not of the last 20 hours, and UTC when that is what the team reads. */
export function timeWords(at: Date, timeZone: string, now: Date): string {
  const time = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hourCycle: 'h23', timeZone }).format(at).replace(/^0(?=\d:)/, '')
  const isOld = Math.abs(now.getTime() - at.getTime()) > 20 * 3_600_000
  return `${isOld ? `${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(at)}, ` : ''}${time}${timeZone === 'UTC' ? ' UTC' : ''}`
}
const sentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`)
export interface Around {
  timeZone: string
  now: Date
  /** The page of the incident. */
  page: string
  /** Where its links may lead. */
  open: OpenPlaces
}
type About = Pick<IncidentDbRow, 'title' | 'report' | 'repairUrl' | 'repairNumber' | 'overAt'>

const titleOf = (incident: About): string => sentence(cut(toldWords(incident.report?.title ?? incident.title), 200))
const reportLink = ({ page }: Around, label = 'Report') => ({ label, url: page })
function repairLinks(incident: About, { open }: Around): Told['links'] {
  const url = openLink(open, incident.repairUrl)
  return url && incident.repairNumber ? [{ label: `Prepared repair #${incident.repairNumber}`, url }] : []
}

/** "Checkout answers 500 since 3:02. Most likely: #209 opens a connection for each request (#209, live since 2:58)." */
export function reportWords(incident: About & { report: IncidentReport }, around: Around, isNew: boolean): Told {
  const { report } = incident
  const [cause] = report.causes
  const start = isNew ? titleOf(incident) : `New: ${titleOf(incident)}`
  const now = `Now: ${sentence(cut(toldWords(report.doNow), 300))}`
  if (!report.found || !cause) return { text: `${start} The cause is not known yet. ${sentence(cut(toldWords(report.summary), 400))}\n${now}`, links: [reportLink(around)] }
  const { change } = cause
  const live = change?.at ? `live since ${timeWords(new Date(change.at), around.timeZone, around.now)}` : null
  const named = change ? toldWords(change.name) : null
  const about = [named, live].filter(Boolean).join(', ')
  const url = change ? openLink(around.open, change.url) : null
  return {
    text: `${start} Most likely: ${cut(toldWords(cause.what), 300)}${about ? ` (${about})` : ''}.\n${now}`,
    links: [reportLink(around), ...(url && named ? [{ label: cut(named, 80), url }] : []), ...repairLinks(incident, around)],
  }
}
export const needsYouWords = (incident: About, question: string | null, around: Around): Told => ({
  text: `${titleOf(incident)} The agent needs an answer${question ? `: ${sentence(cut(toldWords(question), 500))}` : ' before it goes on.'}`, links: [reportLink(around, 'Answer')],
})
export const notLookedWords = (incident: About, why: IncidentWhy | null, around: Around): Told => ({ text: `${titleOf(incident)} No agent looked into it: ${whyWords(why)}.`, links: [reportLink(around, 'Incident')] })
export const failedWords = (incident: About, why: IncidentWhy | null, around: Around): Told => ({ text: `${titleOf(incident)} The agent has no report: ${whyWords(why)}.`, links: [reportLink(around, 'Incident')] })
export const overWords = (incident: About, around: Around): Told => ({ text: `Over since ${timeWords(incident.overAt ?? around.now, around.timeZone, around.now)}: ${titleOf(incident)}`, links: [reportLink(around)] })
export const backWords = (incident: About, at: Date, around: Around): Told => ({ text: `Back since ${timeWords(at, around.timeZone, around.now)}: ${titleOf(incident)} The agent looks again.`, links: [reportLink(around)] })
export const repairWords = (incident: About, around: Around): Told => ({ text: `A repair is prepared: ${titleOf(incident)} Somebody has to look at it and merge it.`, links: [...repairLinks(incident, around), reportLink(around)] })

/** Whether the report says something else than before, for those who read only the channel. */
export function saysOther(before: IncidentReport, after: IncidentReport): boolean {
  const said = (report: IncidentReport) => JSON.stringify([report.found, report.found ? [report.causes[0]?.what, report.causes[0]?.change?.url ?? report.causes[0]?.change?.name] : null, report.doNow])
  return said(before) !== said(after)
}

const TOLD = 20
/** What is new since the thread looked. The words of the alarms are quoted: their tool wrote them. Null: nothing that is worth its time. */
export function newsWords(news: readonly EventRow[], incident: Pick<IncidentDbRow, 'overAt' | 'state'>, timeZone: string, now: Date): string | null {
  const lines = news.flatMap(({ kind, at, data }) => {
    const quoted = `"${cut(toldWords(data.text ?? ''), 200)}"${data.source ? ` (${data.source})` : ''}`
    const time = timeWords(at, timeZone, now)
    if (kind === 'alarm') return [`- ${time}: one more alarm, ${quoted}`]
    if (kind === 'back') return [`- ${time}: back again, ${quoted}`]
    if (kind === 'over') return [`- ${time}: over, ${quoted}`]
    if (kind === 'storm') return [`- ${time}: many different alarms come at the same time. They stand together in this incident now`]
    return []
  })
  if (lines.length === 0) return null
  return [
    'Something changed with the alarms that you look into:', ...lines.slice(0, TOLD), ...(lines.length > TOLD ? [`- and ${lines.length - TOLD} more of this kind`] : []), '',
    incident.overAt ? 'All of them are over now.' : 'They go on.',
    'Look whether that changes what you found: the cause, since when, and what to do now. Then call report_incident again with the whole report. When it changes nothing, say so in one sentence and end your turn.',
  ].join('\n')
}
