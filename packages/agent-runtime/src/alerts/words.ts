/**
 * All words that an alert sends (OBS-4). They name the area, the agent or the connection, a number and an address of the Console, and never what
 * is in a case. The Console has the same in the language of whoever reads it.
 */
import type { Follow, RequestKind } from '@nexgile/agent-spec/content-rules'
import { SEVERITIES } from '@nexgile/agent-spec/schema'
import type { WorkKind } from '@nexgile/agent-spec/work-kinds'
import type { JsonObject, LetterDanger } from '../contracts/index.ts'
import { dayOf, momentOf, timeOf } from '../ledger/index.ts'
import { type SeriesWhy, WHY_NO_TRY, wordsOfTry } from '../series/index.ts'
import { lastWords } from '../people/mail/reply.ts'
import type { AlertMessageKind, AlertTimeRow } from '../store/index.ts'
import { FOUND_WITHIN_MS, isOfDay } from './causes.ts'
import { type AlertWhen, ONCE_KINDS } from './rule.ts'

const MINUTE = 60_000

/** `2 days 3 hours`, `40 minutes`: the two largest parts. */
export function lasting(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE))
  const parts = ([[Math.floor(minutes / 1440), 'day'], [Math.floor(minutes / 60) % 24, 'hour'], [minutes % 60, 'minute']] as const).filter(([count]) => count > 0)
  const first = parts[0]![1]
  // two days and five minutes are two days
  return parts.slice(0, 2).filter(([, unit]) => first !== 'day' || unit !== 'minute').map(([count, unit]) => `${count} ${unit}${count === 1 ? '' : 's'}`).join(' ')
}
const seconds = (count: number): string => (count < 120 ? `${count} seconds` : lasting(count * 1000))
const many = (count: number, one: string, more = `${one}s`): string => `${count.toLocaleString('en-US')} ${count === 1 ? one : more}`
const dollars = (usd: string): string => `US$ ${Number(usd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** `of the agent "clerk" of "refunds"`, or nothing for the whole area. */
const whose = ({ package: name, agent }: Record<string, string | undefined>): string => (agent !== undefined ? ` of the agent "${agent}" of "${name}"` : name !== undefined ? ` of "${name}"` : '')

/** Of which kind of work, when the alert is about one alone. */
const ofWork = ({ work, tool }: Record<string, string | undefined>): string => (work === undefined ? '' : work === 'call' ? ` of the calls${tool === undefined ? '' : ` of "${tool.slice(tool.indexOf(':') + 1)}"`}` : ` of the ${KINDS[work as WorkKind].toLowerCase()}`)
const KINDS: Readonly<Record<WorkKind, string>> = { run: 'Runs', answer: 'Answers', talk: 'Conversations', call: 'Calls of tools' }

/** `2 high, 4 medium and 6 low` */
const bySeverity = (found: JsonObject): string => {
  const parts = SEVERITIES.flatMap((word) => (found[word] === undefined ? [] : [`${Number(found[word]).toLocaleString('en-US')} ${word}`]))
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

const ENDS: Record<string, (about: Record<string, string>) => string> = {
  secret: ({ connection }) => `The secret of the connection "${connection}"`,
  named_secret: ({ named }) => `The time of the secret "${named}"`,
  certificate: ({ connection }) => `The certificate of the connection "${connection}"`,
  bot_certificate: ({ channel }) => `The certificate of the bot of "${channel}"`,
  model_certificate: ({ connection }) => `The certificate of the connection "${connection}" to models`,
  sender_certificate: ({ certificate, trigger }) => `The certificate "${certificate}" of the address "${trigger}"`,
  setting: ({ setting, certificate }) => (certificate === undefined ? `The time of "${setting}" of the settings file` : `The certificate "${certificate}" of "${setting}" of the settings file`),
  access_key: ({ key }) => `The access key "${key}"`,
  release_key: ({ name }) => `The release key "${name}"`,
  model: ({ model, connection }) => `The model "${model}" of the connection "${connection}"`,
  agent: ({ package: name, ...rest }) => {
    const [kind, id] = Object.entries(rest).find(([key]) => key !== 'what') ?? ['agent', '']
    return `The time of the ${kind} "${id}" of "${name}"`
  },
}

/** What somebody asks for, and never whose data it is: an email or a chat is no place for that. */
const REQUESTED: Readonly<Record<RequestKind, string>> = {
  know: 'which data is here', copy: 'a copy of it', correct: 'that it is corrected', delete: 'that it is deleted', limit: 'that it is not used any more', no_sale: 'that it is not sold or passed on', no_automation: 'that no program decides alone', explain: 'why a program decided so',
}

const DANGER: Readonly<Record<LetterDanger, string>> = { hurt: 'that somebody was hurt', gas: 'that it smells of gas', fire: 'that something burnt or burst', shock: 'that somebody got an electric shock', could: 'that something can hurt somebody', data: 'that data came into the wrong hands' }

const MODEL_SAYS: Record<string, string> = { away: 'does not answer', slow: 'is too slow', limit: 'takes no more requests for now', refused: 'does not take our key', gone: 'is not there any more' }

/** Of this budget nothing is left: what it says about its end holds from now on. */
export const isUsedUp = ({ about, found }: Pick<AlertTimeRow, 'about' | 'found'>): boolean => about.budget !== undefined && about.several === undefined && Number(found.percent) >= 100

/** What a budget does to new runs, before its end and at its end. One that is asked before each question to a model holds back runs at work too. */
function endOf({ about, found }: Pick<AlertTimeRow, 'about' | 'found'>, timeZone: string): string[] {
  const does = { wait: 'wait', refuse: 'are refused', slow: 'go one at a time', warn: null }[String(found.atEnd)]
  if (about.budget === undefined || about.several !== undefined || does === undefined) return []
  if (does === null) return [isUsedUp({ about, found }) ? 'Nothing is held back.' : 'When it is used up, nothing is held back.']
  const who = `${found.asksCalls === true ? 'runs and questions to models' : 'runs'}${found.subjects === undefined ? '' : ' of whoever has used up their part'}`
  if (!isUsedUp({ about, found })) return [`When it is used up, new ${who} ${does}.`]
  return [`New ${who} ${does} until ${found.until === undefined ? '' : `${momentOf(new Date(String(found.until)), timeZone)}, or until `}an administrator gives more.`]
}

const RULES: Record<string, (name: string) => string> = {
  value: (name) => `The rule for the kind "${name}"`, mark: (name) => `The rule for hidden orders ("${name}")`, harm: (name) => `The rule for harmful content ("${name}")`, server: (name) => `The check "${name}"`,
}
const ruleIn = ({ what }: AlertTimeRow['about'], name: string): string => (RULES[what!] ?? ((of) => `The rule "${of}"`))(name)
const FOLLOWED: Record<Follow, string> = { note: 'The record says so, and nothing else', warn: 'It went on, and it stands on the page Problems', ask: 'A person decides', refuse: 'It did not go on' }
const inRunsAndTexts = (runs: number, texts: number, of: string): string =>
  [...(runs > 0 ? [`in ${runs === 1 ? 'a run' : many(runs, 'run')}${of}`] : []), ...(texts > 0 ? [`in ${texts === 1 ? 'a text that was' : `${many(texts, 'text')} that were`} not let in${runs > 0 ? '' : of}`] : [])].join(', and ')

/** What is wrong, in one sentence without its end. Of several together, the first one stands for all. */
export function titleOf(when: AlertWhen, { about, found }: Pick<AlertTimeRow, 'about' | 'found'>, at: Date, timeZone: string): string {
  if (about.several !== undefined) return `${titleOf(when, { about: found.first as Record<string, string>, found }, at, timeZone)}, and ${Number(found.count) - 1} more like this`
  const text = (name: string): string => String(found[name])
  const number = (name: string): number => Number(found[name])
  switch (when.kind) {
    case 'runs_failed': return `${text('percent')} % of the runs${whose(about)} failed within ${lasting(when.withinMinutes * MINUTE)}`
    case 'run_slow': return `${number('runs') === 1 ? 'A run' : many(number('runs'), 'run')} of "${about.package}.${about.workflow}" ${number('runs') === 1 ? 'takes' : 'take'} longer than ${seconds(when.seconds)}`
    case 'cost': return `The models${whose(about)} have cost ${dollars(text('usd'))} ${when.per === 'day' ? 'today' : 'this month'}, which is more than ${dollars(when.usd)}`
    case 'budget': return `The budget "${about.budget}" is ${isUsedUp({ about, found }) && found.subjects === undefined ? `used up, at ${text('percent')} %` : `at ${text('percent')} %`}${number('subjects') > 1 ? `, for ${number('subjects')} of those who have a part of it` : ''}`
    case 'score': return `The score${ofWork(about)}${whose(about)} is ${text('score')}${found.days === undefined ? '' : ` in the last ${number('days')} days`}, which is under ${when.under}`
    case 'finding':
      if (isOfDay({ about })) return `Judges found ${number('findings') === 1 ? 'one thing that is' : `${many(number('findings'), 'thing')} that are`} not good${about.work === undefined ? '' : ` in${ofWork(about).slice(3)}`}${whose(about)}: ${bySeverity(found)}`
      return `The judge "${text('title')}" found something critical in ${about.work === undefined ? 'the work' : ofWork(about).slice(4)} of the agent "${about.agent}" of "${about.package}"`
    case 'rule_found': return `${ruleIn(about, text('name'))} (${text('severity')}) found something ${inRunsAndTexts(number('runs'), number('notLetIn'), whose(about))}`
    case 'connection_away': return `The connection "${about.connection}" ${found.refused === true ? 'does not take our sign-in' : 'does not answer'}`
    case 'model_away': return `The model "${about.model}" of the connection "${about.connection}" ${MODEL_SAYS[text('reason')] ?? MODEL_SAYS.away}`
    case 'model_changed': return `Another model answers behind the name "${about.model}" of the connection "${about.connection}": "${about.version}", and "${text('before')}" before`
    case 'approval_waits': return `${many(number('waiting'), 'approval')} for "${about.role}" ${number('waiting') === 1 ? 'waits' : 'wait'}, the first one for ${lasting(at.getTime() - Date.parse(text('oldest')))}`
    case 'schedule_late': return `The schedule "${found.title ?? about.schedule}" did not start its run`
    case 'queue_long': return `${many(number('runs'), 'run')} wait for their turn`
    case 'ends_soon': {
      const until = found.until === null ? null : new Date(text('until'))
      return `${(ENDS[about.what!] ?? (() => 'Something'))(about)} ${until === null ? 'ends soon' : until <= at ? `ended on ${dayOf(until, timeZone)}` : `ends on ${dayOf(until, timeZone)}`}`
    }
    case 'request_due': {
      if (about.what === 'may_have_come') return `${number('asks') === 1 ? 'Somebody' : `${number('asks')} people`} may have asked about their data${number('asks') === 1 ? '' : ', the first one'} on ${text('came')}, and nobody has looked at it yet`
      return `The request ${about.request} of a person about their data ${text('due') < dayOf(at, timeZone) ? 'should have been answered by' : 'wants an answer by'} ${text('due')}`
    }
    case 'promise_due': {
      const [isMany, isLate] = [number('promises') !== 1, about.due! < dayOf(at, timeZone)]
      if (about.of === 'them') return `${isMany ? `${number('promises')} things` : 'Something'} ${isLate ? (isMany ? 'were' : 'was') : isMany ? 'are' : 'is'} wanted by ${about.due}, and nothing was done for ${isMany ? 'them' : 'it'}${isLate ? '' : ' yet'}`
      return `${isMany ? `${number('promises')} promises` : 'A promise'} of agents to people outside ${isLate ? 'should have been kept by' : isMany ? 'want to be kept by' : 'wants to be kept by'} ${about.due}, and nobody has ${isMany ? 'them' : 'it'}`
    }
    case 'danger_reported': return `A letter of ${text('came')} may say ${DANGER[found.says as LetterDanger]}, and nobody looks after it yet`
    case 'came_back': return `${number('letters') === 1 ? 'A mail' : many(number('letters'), 'mail')} of "${about.package}.${about.workflow}" came back as undeliverable on ${about.came}, and nobody has seen to ${number('letters') === 1 ? 'it' : 'them'} yet`
    case 'action_unknown': return `Nobody can say whether ${number('actions') === 1 ? 'an action' : many(number('actions'), 'action')} happened`
    case 'tries_over': {
      const name = `${found.isSchedule === true ? `"${text('title')}" of ${momentOf(new Date(text('planned')), timeZone)}` : `A run of "${text('title')}"`}`
      if (about.try !== undefined) return `${name} failed at ${about.try === '1' ? 'the first run' : `try ${about.try}`} and is tried again`
      return found.state === 'asks' ? `${name} failed, and somebody has to go on with it` : `${name} did not go well${triesOf(found).length > 1 ? `, ${triesOf(found).length} times` : ''}`
    }
    case 'calls_wrong': return about.what === 'slow' ? `The call "${text('title')}" took ${tookOf(found)}, which is too long` : `The call "${text('title')}" went wrong ${number('times') === 1 ? '' : `${found.isMore === true ? 'at least ' : ''}${number('times').toLocaleString('en-US')} times one after the other`}`.trimEnd()
  }
}

const tookOf = ({ tookMs }: JsonObject): string => `${(Number(tookMs) / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })} seconds`

/** What stands beside the sentence. */
function factsOf(when: AlertWhen, { found }: Pick<AlertTimeRow, 'found'>, timeZone: string): Array<[string, string]> {
  switch (when.kind) {
    case 'runs_failed': return [['Runs', `${String(found.failed)} of ${String(found.ended)}`], ...(found.most === undefined ? [] : [['Most of them', String(found.most)] as [string, string]])]
    case 'run_slow': return [['The slowest', seconds(Number(found.slowestSeconds))]]
    case 'budget': return found.until === undefined ? [] : [['Until', momentOf(new Date(String(found.until)), timeZone)]]
    case 'score': return [[`${KINDS[when.work ?? 'run']} that were judged`, String(found.judged)]]
    case 'finding': return [['Findings', Number(found.findings).toLocaleString('en-US')], ['The last one', momentOf(new Date(String(found.last)), timeZone)]]
    case 'rule_found': return [['What followed', FOLLOWED[found.follows as Follow]], ['The last one', momentOf(new Date(String(found.last)), timeZone)]]
    case 'request_due': return found.asked === undefined ? [] : [['They ask for', REQUESTED[found.asked as RequestKind]]]
    case 'schedule_late': return [['It was due', momentOf(new Date(String(found.due)), timeZone)]]
    case 'tries_over': return triesOf(found).map((one) => [timeOf(new Date(one.at), timeZone), wordsOfTry(one)])
    case 'calls_wrong': return [['The last answer', found.status === undefined ? 'none' : `HTTP ${String(found.status)}`], ...(found.tookMs === undefined ? [] : [['It took', tookOf(found)] as [string, string]])]
    default: return []
  }
}

/** What judges found on a day: the worst first, by names alone. */
function factsOfDay({ worst, more, from, until }: JsonObject, timeZone: string): Array<[string, string]> {
  const each = (worst as Array<Record<'package' | 'agent' | 'title' | 'severity' | 'findings', string | number>>).map((one) => `${one.findings} × "${one.title}", ${one.severity} (${one.agent} of ${one.package})`)
  return [
    ['The worst of them', [...each, ...(Number(more) > 0 ? [`${Number(more)} more`] : [])].join('; ')], ['Found from', momentOf(new Date(String(from)), timeZone)], ['Until', momentOf(new Date(String(until)), timeZone)],
  ]
}

/** Every try, with the reason why it failed. */
const triesOf = (found: JsonObject): Array<{ at: string; failedAs: string; step: string | null; system: string | null }> =>
  (found.tries as Array<{ at: string; as: string; step?: string; system?: string }>).map(({ at, as, step = null, system = null }) => ({ at, failedAs: as, step, system }))

/** What comes after the tries. */
function afterTries(when: AlertWhen, { about, found }: Pick<AlertTimeRow, 'about' | 'found'>, timeZone: string): string[] {
  if (when.kind !== 'tries_over' || about.several !== undefined) return []
  if (about.try !== undefined) return found.next === undefined ? [] : [`The next try is at ${timeOf(new Date(String(found.next)), timeZone)}.`]
  return [WHY_NO_TRY[found.why as SeriesWhy] || 'It is not tried again.']
}

/** What one message says, for every way. */
export interface Said {
  /** Of the words before it: `Over`, or nothing. */
  kind: AlertMessageKind | 'test'
  /** Told again because it became worse, and not because nobody has taken it. */
  isWorse?: true
  /** Of a budget: it says that nothing is left. */
  isUsedUp?: true
  title: string
  /** What else there is to say, in whole sentences. */
  lines: string[]
  facts: Array<[string, string]>
  area: { id: string; name: string }
  /** The name of the alert in the settings. */
  alert: string
}

export function sayingOf(kind: AlertMessageKind, when: AlertWhen, time: AlertTimeRow, { at, timeZone, area, alert, againMinutes, isWorse = false }: { at: Date; timeZone: string; area: Said['area']; alert: string; againMinutes: number | null; isWorse?: boolean }): Said {
  const title = titleOf(when, time, at, timeZone)
  if (isOfDay(time)) return { kind, title, lines: ['Such a message comes once a day at most. What is critical is told at once.'], facts: factsOfDay(time.found, timeZone), area, alert }
  const { among } = time.found
  const facts: Said['facts'] = [...(Array.isArray(among) ? [['Among them', among.join(', ')] as [string, string]] : factsOf(when, time, timeZone)), ...(ONCE_KINDS.has(when.kind) ? [] : [['Since', momentOf(time.since, timeZone)] as [string, string]])]
  if (kind !== 'over') {
    const again = ONCE_KINDS.has(when.kind) && againMinutes === null ? '' : againMinutes === null ? 'You hear of it once more when it is over.' : `You hear of it again after ${lasting(againMinutes * MINUTE)}, unless somebody takes it.`
    return { kind, ...(isWorse && { isWorse: true as const }), ...(isUsedUp(time) && { isUsedUp: true as const }), title, lines: [...afterTries(when, time, timeZone), ...endOf(time, timeZone), ...(kind === 'again' && !isWorse ? [`Nobody has taken it, and it lasts for ${lasting(at.getTime() - time.since.getTime())} now.`] : []), ...(again === '' ? [] : [again])], facts, area, alert }
  }
  const end = time.overAt ?? at
  const why = time.overWhy === 'off' ? 'The alert was switched off while it lasted.' : time.overWhy === 'removed' ? 'The alert was removed while it lasted.' : when.kind === 'finding' ? `Nothing like it was found for ${lasting(FOUND_WITHIN_MS)}.` : `It lasted ${lasting(end.getTime() - time.since.getTime())}.`
  return { kind, title, lines: [why], facts: [['Since', momentOf(time.since, timeZone)], ['Over', momentOf(end, timeZone)]], area, alert }
}

/** Of a message that somebody sends to see whether it arrives. */
export const testSaying = (area: Said['area'], alert: string): Said => ({
  kind: 'test', title: 'This is a test, and nothing is wrong', lines: ['Somebody has pressed "Send a test" for this alert. A real one says here what is wrong.'], facts: [], area, alert,
})

const cut = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, '')}…`)

const BEFORE: Record<Said['kind'], string> = { open: '', again: 'Still: ', over: 'Over: ', test: 'Test: ' }
const NO_CASE = 'This message holds no text of a case.'
const titled = ({ kind, isWorse, title }: Said): string => `${isWorse ? '' : BEFORE[kind]}${title}`
/** The line above everything, such as the subject of an email. */
export const headOf = (said: Said): string => `[${said.area.name}] ${titled(said)}`

/** `replyTo`: who reads an answer. Null: nobody. */
export function emailOf(said: Said, link: string, replyTo: string | null): { subject: string; text: string } {
  const { lines, facts, area, alert, kind } = said
  return {
    // one line, however the names in it are written
    subject: cut(headOf(said).replaceAll(/\s+/g, ' '), 200),
    text: [
      `${titled(said)}.`, '', ...lines, '', ...[...facts, ['Area', area.name] as const, ['Alert', alert] as const].map(([name, value]) => `${name}: ${value}`), '',
      `${kind === 'open' || kind === 'again' ? 'Look at it, and take it' : 'Look at it'}: ${link}`, '', NO_CASE, '', lastWords(replyTo),
    ].join('\n'),
  }
}

/**
 * An Adaptive Card in a message, as the workflow "Send webhook alerts to a channel" of Microsoft Teams takes it
 * (https://learn.microsoft.com/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook). A `TextRun` shows its text as it is,
 * and a `TextBlock` would read marks in it: a name could hold a link then.
 */
export function teamsBodyOf(said: Said, link: string): JsonObject {
  const { lines, facts, area, alert, kind } = said
  const block = (text: string, more: JsonObject = {}): JsonObject => ({ type: 'RichTextBlock', inlines: [{ type: 'TextRun', text, ...more }] })
  const color = kind === 'over' ? 'good' : kind === 'test' ? 'default' : 'attention'
  return {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      contentUrl: null,
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4', fallbackText: headOf(said),
        body: [
          block(titled(said), { weight: 'bolder', size: 'medium', color }),
          ...lines.map((line) => block(line)),
          ...[...facts, ['Area', area.name] as const, ['Alert', alert] as const].map(([name, value]) => block(`${name}: ${value}`, { isSubtle: true })),
        ],
        actions: [{ type: 'Action.OpenUrl', title: 'Open the alert', url: link }],
        msteams: { width: 'Full' },
      },
    }],
  }
}

const slackText = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
/** As an incoming webhook of Slack takes it (https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks). `plain_text` shows names as they are. */
export function slackBodyOf(said: Said, link: string): JsonObject {
  const { lines, facts, area, alert } = said
  const plain = (text: string): JsonObject => ({ type: 'section', text: { type: 'plain_text', text: cut(text, 3000), emoji: false } })
  return {
    text: slackText(headOf(said)),
    blocks: [
      plain(titled(said)),
      ...lines.map(plain),
      { type: 'context', elements: [{ type: 'plain_text', text: cut([...facts, ['Area', area.name] as const, ['Alert', alert] as const].map(([name, value]) => `${name}: ${value}`).join(' · '), 3000), emoji: false }] },
      { type: 'section', text: { type: 'mrkdwn', text: `<${slackText(link)}|Open the alert>` } },
    ],
  }
}
