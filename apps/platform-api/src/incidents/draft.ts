/**
 * The report on an incident afterwards (AUT-6): a draft in Markdown, made from what is written down already. No model writes it, so nothing stands in it that the report, the alarms or
 * the platform did not say, and each entry of its time line leads to where it comes from. People finish it. Pure.
 */
import type { IncidentReport } from '@nexgile/platform-client'
import type { EventRow, IncidentDbRow } from './store.ts'
import { timeWords, whyWords } from './words.ts'

export interface DraftOf {
  incident: Pick<IncidentDbRow, 'number' | 'title' | 'service' | 'environment' | 'beganAt' | 'overAt' | 'reportAt' | 'repairState' | 'repairNumber' | 'repairUrl' | 'begunAt'>
  /** With the links that may be opened only. */
  report: IncidentReport | null
  events: readonly EventRow[]
  tool: string
  alarms: number
  timeZone: string
  /** The page of the incident. */
  page: string
}

/** Words that somebody else wrote stand in the draft as they are: no heading, list, picture or link of theirs. */
export const plain = (text: string): string => text.replace(/\s+/g, ' ').trim().replace(/[\\`*_[\]<>|#~]/g, (c) => `\\${c}`).replace(/^([-+])(?= )/, '\\$1').replace(/^(\d+)([.)])(?= )/, '$1\\$2')
const link = (label: string, url: string | null | undefined): string => (url ? `[${plain(label)}](<${url.replace(/[<>\s]/g, encodeURIComponent)}>)` : plain(label))
const source = ({ name, url }: { name: string; url?: string | undefined }): string => link(name, url)

function lasted(from: Date, to: Date): string {
  const minutes = Math.max(1, Math.round((to.getTime() - from.getTime()) / 60_000))
  const [days, hours, rest] = [Math.floor(minutes / 1_440), Math.floor((minutes % 1_440) / 60), minutes % 60]
  const parts = [[days, 'day'], [hours, 'hour'], [rest, 'minute']] as const
  return parts.filter(([n]) => n > 0).slice(0, 2).map(([n, name]) => `${n} ${name}${n === 1 ? '' : 's'}`).join(' ')
}

const DID: Partial<Record<EventRow['kind'], (event: EventRow) => string>> = {
  alarm: ({ data }) => `Alarm: ${plain(data.text ?? '')}`,
  back: ({ data }) => `Alarm came back: ${plain(data.text ?? '')}`,
  over: ({ data }) => `Alarm over: ${plain(data.text ?? '')}`,
  storm: () => 'Many different alarms came at the same time',
  begun: () => 'An agent began to look into it',
  report: () => 'The agent reported what it found',
  report_changed: () => 'The agent reported again, with something new',
  not_looked: ({ data }) => `No agent looked into it: ${whyWords((data.why ?? null) as Parameters<typeof whyWords>[0])}`,
  repair_begun: ({ byName }) => `An agent began to prepare a repair${byName ? `, asked by ${plain(byName)}` : ''}`,
  repair_ready: () => 'A repair was ready to be looked at',
  repair_ended: ({ data }) => (data.why === 'merged' ? 'The repair was merged' : data.why === 'closed' ? 'The prepared repair was closed without being merged' : 'No repair came of it'),
}

export function draftOf({ incident, report, events, tool, alarms, timeZone, page }: DraftOf): string {
  const end = incident.overAt
  const about = incident.overAt ?? incident.reportAt ?? incident.beganAt
  // with its day, unless all of it was on one
  const day = (at: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone }).format(at)
  const time = (at: Date) => timeWords(at, timeZone, at)
  const when = (at: Date) => (day(at) === day(incident.beganAt) ? time(at) : `${day(at)}, ${time(at)}`)
  const [cause, ...others] = report?.causes ?? []
  const began = report?.since ? new Date(report.since) : incident.beganAt

  const times = [
    ...(report?.times ?? []).map((one) => ({ at: new Date(one.at), text: plain(one.text), from: source(one.source) })),
    ...events.flatMap((event) => {
      const text = DID[event.kind]?.(event)
      const { source: name, url } = event.data
      return text ? [{ at: event.at, text, from: ['alarm', 'back', 'over', 'repair_ready', 'repair_ended'].includes(event.kind) && name ? source({ name, url: url ?? page }) : link('Incident', page) }] : []
    }),
  ].sort((a, b) => a.at.getTime() - b.at.getTime())

  const facts = (list: IncidentReport['causes'][number]['speaksFor']) => list.map(({ text, source: from }) => `- ${plain(text)} (${source(from)})`)
  const section = (title: string, lines: readonly string[], or: string): string[] => ['', `## ${title}`, '', ...(lines.length > 0 ? lines : [or])]
  return [
    `# Report on incident #${incident.number}: ${plain(report?.title ?? incident.title)}`,
    '',
    '*A draft, made from what was written down. Check it, and fill in what stands in brackets.*',
    '',
    `- **Began:** ${day(began)}, ${time(began)}${timeZone === 'UTC' ? '' : ` (${timeZone})`}`,
    `- **Over:** ${end ? `${day(end)}, ${time(end)}, after ${lasted(began, end)}` : 'not yet'}`,
    ...(incident.service ? [`- **Service:** ${plain(incident.service)}${incident.environment ? `, ${plain(incident.environment)}` : ''}`] : []),
    `- **Noticed by:** ${plain(tool)}, ${alarms} ${alarms === 1 ? 'alarm' : 'alarms'}`,
    `- **All of it:** [incident #${incident.number}](<${page}>)`,
    ...section('What happened', report?.summary ? [plain(report.summary)] : [], '[What happened, in two or three sentences]'),
    ...section('Whom it hit', report?.effect ? [plain(report.effect)] : [], '[Who noticed it, and what did not work for them]'),
    ...section('Cause', !cause ? [] : [
      `${report!.found ? '' : 'The cause was not found. The agent’s best guess: '}${plain(cause.what)}${cause.change ? ` Brought by ${source(cause.change)}.` : ''}`,
      ...(cause.speaksFor.length > 0 ? ['', 'What speaks for it:', '', ...facts(cause.speaksFor)] : []),
      ...(cause.speaksAgainst.length > 0 ? ['', 'What speaks against it:', '', ...facts(cause.speaksAgainst)] : []),
      ...(others.length > 0 ? ['', 'Looked at too:', '', ...others.map((one) => `- ${plain(one.what)}`)] : []),
    ], '[Not known]'),
    ...section('Time line', times.map(({ at, text, from }) => `- **${when(at)}** ${text} (${from})`), '[Nothing was written down]'),
    ...section('What ended it', incident.repairState === 'merged' && incident.repairUrl ? [`${link(`#${incident.repairNumber}`, incident.repairUrl)} was merged. [What else was done]`] : [], '[Who did what, and when]'),
    ...section('So that it does not happen again', (report?.later ?? []).map((one) => `- [ ] ${plain(one)}`), '- [ ] [What, who, until when]'),
    ...(report?.notLooked.length ? section('What nobody could look at', report.notLooked.map(({ what, why }) => `- ${plain(what)}: ${plain(why)}`), '') : []),
    '',
    `*Made from what was known on ${day(about)}, ${time(about)}.*`,
    '',
  ].join('\n')
}
