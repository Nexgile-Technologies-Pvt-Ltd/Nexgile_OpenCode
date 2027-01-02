/**
 * How an administrator sets up the alerts of an area on a page (OBS-4, #2050): what the setting says, what signs a webhook and the address of a chat in the
 * same step, and the alerts that are proposed for a new area. docs/agents/alerts.md is the page.
 */
import { ALERT_NUMBERS, type AlertDesk, type AlertKind, type AlertRule, type AlertRules, alertSchema, type AlertWay, needsSecret, type TestedWay, wayKey, writeAlert } from '@nexgile/agent-runtime/alerts'
import type { SettingAnswer, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import type { Clock, Json } from '@nexgile/agent-runtime/contracts'
import { ADDRESS_WORDS, OLD_SECRET_MS, webhookAddress } from '@nexgile/agent-runtime/programs'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { sealSecret, usableAsSecret } from '@nexgile/agent-runtime/secrets'
import { type AlertSecretRow, type AreaTx, holdArea, listAlertSecrets, nextAlertSecret, type PersonInArea, putAlertSecret, type Store } from '@nexgile/agent-runtime/store'
import { keyOfSecret } from '@nexgile/agent-runtime/triggers'
import { closedPlace, PART_OF_KIND } from './alert-problems.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { readValue, type Settings } from './settings.ts'

/** What is typed for a way of an alert, by its place in `tell`: what signs a webhook, or the address of a chat. */
export type SecretsOfWays = Readonly<Record<string, string>>

export interface AlertToSave {
  alert: string
  /** As the settings file writes it. */
  rule: Json
  secrets: SecretsOfWays
  replaces: number | null
  reason: string
  by: string
}
export interface WrongSecret {
  kind: 'wrong_secret'
  /** The place of its way. */
  place: number
  message: string
}
export type AlertAnswer = { kind: 'saved'; number: number | null; proposal: string | null } | WrongSecret | (SettingAnswer & { kind: 'refused' })

/** What stands beside a way that needs a secret. Null: nobody has given it, so nothing goes this way. */
export type ShownSecretOfWay = Pick<AlertSecretRow, 'changedBy' | 'changedByName' | 'changedAt' | 'oldUntil'> | null

export interface ProposedAlert {
  alert: string
  rule: AlertRule
}

export interface SavedAlertsOptions {
  settings: Pick<Settings, 'areas' | 'development' | 'encryptionKeys' | 'network'>
  areaSettings: AreaSettingsNow
  store: Store
  desk: Pick<SettingsDesk, 'change' | 'one'>
  alerts: Pick<AlertDesk, 'test'>
  clock: Pick<Clock, 'now'>
}

/** So many are proposed for a new area. */
const PROPOSED = 11
const BY_EMAIL: AlertWay = { by: 'email', roles: ['operator', 'administrator'] }
/** The most useful first. Those whose part is off in the area are left out, and the next ones take their place. */
const PROPOSALS: ReadonlyArray<[alert: string, rule: Pick<AlertRule, 'when'> & Partial<Pick<AlertRule, 'forMinutes' | 'tell' | 'againMinutes'>>]> = [
  ['runs-fail', { when: { kind: 'runs_failed', percent: ALERT_NUMBERS.failed.percent, atLeast: ALERT_NUMBERS.failed.atLeast, withinMinutes: ALERT_NUMBERS.failed.withinMinutes } }],
  // nothing fails while a model is away: everything waits, so else nobody would hear of it
  ['model-away', { when: { kind: 'model_away' }, forMinutes: ALERT_NUMBERS.modelMinutes }],
  ['budget-nearly-used', { when: { kind: 'budget', percent: ALERT_NUMBERS.budgetPercent } }],
  // one finding can be worse than any average: critical ones are told at once, the others once a day
  ['bad-finding', { when: { kind: 'finding', from: 'low' }, tell: [{ by: 'email', owner: true }] }],
  ['score-falls', { when: { kind: 'score', under: ALERT_NUMBERS.scoreUnder }, tell: [{ by: 'email', owner: true }] }],
  ['connection-away', { when: { kind: 'connection_away' }, forMinutes: ALERT_NUMBERS.connectionMinutes }],
  ['approval-waits', { when: { kind: 'approval_waits' }, forMinutes: ALERT_NUMBERS.approvalMinutes, tell: [{ by: 'email', group: true }] }],
  // the next lamp is sold in the minute in which nobody reads that the last one has burnt somebody
  ['danger-in-a-letter', { when: { kind: 'danger_reported' }, againMinutes: 60 }],
  // a law gives days for it, and nobody who forgets it hears of it from a run
  ['request-due', { when: { kind: 'request_due', days: ALERT_NUMBERS.requestDays.before }, againMinutes: 1440 }],
  // only the person who got the letter knows of it
  ['promise-due', { when: { kind: 'promise_due', days: ALERT_NUMBERS.promiseDays.before }, againMinutes: 1440 }],
  // the case says done, and the customer waits
  ['mail-came-back', { when: { kind: 'came_back' }, againMinutes: 1440 }],
  ['action-unknown', { when: { kind: 'action_unknown' }, forMinutes: ALERT_NUMBERS.unknownActionMinutes }],
  ['schedule-late', { when: { kind: 'schedule_late' }, forMinutes: ALERT_NUMBERS.scheduleMinutes }],
  ['model-changes', { when: { kind: 'model_changed' } }],
  ['ends-soon', { when: { kind: 'ends_soon', days: ALERT_NUMBERS.endsInDays } }],
  ['queue-long', { when: { kind: 'queue_long', runs: ALERT_NUMBERS.queue.runs }, forMinutes: ALERT_NUMBERS.queue.minutes }],
]

export class SavedAlerts {
  constructor(private readonly options: SavedAlertsOptions) {}

  /** What an alert of this area may ask about. */
  isThere(areaId: string, kind: AlertKind): boolean {
    const part = PART_OF_KIND[kind]
    return part === undefined || hasFeature(this.options.settings, areaId, part)
  }

  /** The proposals of the area that it does not have yet. */
  proposals(areaId: string): ProposedAlert[] {
    const has = this.options.areaSettings.of(areaId, 'alerts')
    return PROPOSALS.filter(([, { when }]) => this.isThere(areaId, when.kind)).slice(0, PROPOSED)
      .filter(([alert]) => !Object.hasOwn(has, alert))
      .map(([alert, { when, forMinutes, againMinutes, tell = [BY_EMAIL] }]) => ({ alert, rule: alertSchema.parse({ when, forMinutes, againMinutes, tell }) }))
  }

  /** Who gave each way of each alert its secret, in the order of the ways. A way without a word needs none. */
  async secretsOf(areaId: string, rules: AlertRules): Promise<Map<string, Array<ShownSecretOfWay | undefined>>> {
    const { store, clock } = this.options
    const kept = new Map((await store.inArea(areaId, (tx) => listAlertSecrets(tx, clock.now()), 'alerts.list_secrets')).map((row) => [`${row.alert} ${row.way}`, row]))
    return new Map(Object.entries(rules).map(([alert, { tell }]) => [alert, tell.map((way) => (needsSecret(way.by) ? (kept.get(`${alert} ${wayKey(way)}`) ?? null) : undefined))]))
  }

  async save(areaId: string, { alert, rule, secrets, replaces: given, reason, by }: AlertToSave): Promise<AlertAnswer> {
    const { areaSettings, desk, store } = this.options
    await areaSettings.look()
    const name = `alerts.${alert}`
    const has = areaSettings.of(areaId, 'alerts')
    const isNew = !Object.hasOwn(has, alert)
    // somebody has taken away the one that was here. A new one writes over nobody
    const replaces = given ?? (isNew ? desk.one(areaId, name).change?.row.number ?? null : null)
    const reading = readValue(alertSchema, rule)
    // what is wrong with it, the settings say
    const tell = reading.ok ? reading.value.tell : []
    const typed = await this.wrongIn(tell, reading.ok ? secrets : {})
    if ('kind' in typed) return typed
    if (reading.ok && reading.value.on) {
      const before = (await this.secretsOf(areaId, { [alert]: reading.value })).get(alert)!
      const lacks = tell.findIndex((way, place) => before[place] === null && !Object.hasOwn(typed.values, wayKey(way)))
      if (lacks >= 0) return { kind: 'wrong_secret', place: lacks, message: tell[lacks]!.by === 'webhook' ? 'is missing: it signs each call, and whoever is called checks it' : 'is missing: it is the address that the chat has given for this' }
    }
    // both hold from the same moment, or neither does
    let isKept = false
    const keep = async (tx: AreaTx): Promise<void> => {
      for (const way of tell) if (Object.hasOwn(typed.values, wayKey(way))) await this.keep(tx, areaId, alert, way, typed.values[wayKey(way)]!, by)
      isKept = true
    }
    const answer = await desk.change(areaId, { name, value: rule, replaces, reason, by }, keep)
    const isSame = answer.kind === 'changed' || (answer.kind === 'refused' && answer.code === 'unchanged')
    // the same request once more, or only another secret
    if (isSame && !isKept && Object.keys(typed.values).length > 0) {
      await store.inArea(areaId, keep, 'alerts.save')
      return { kind: 'saved', number: answer.kind === 'changed' ? answer.number : given, proposal: null }
    }
    if (answer.kind === 'refused') return answer
    return answer.kind === 'waits' ? { kind: 'saved', number: null, proposal: answer.proposal } : { kind: 'saved', number: answer.number, proposal: null }
  }

  /**
   * Turns on every proposal that the area does not have. `instead`: where they go when the installation sends no emails. Gives those that are on now, those that wait for a second
   * administrator, and why one of them is not there.
   */
  async turnOn(areaId: string, { instead, reason, by }: { instead: { way: AlertWay; secret: string } | null; reason: string; by: string }): Promise<{ made: string[]; waits: string[]; refused: (AlertAnswer & { kind: 'refused' | 'wrong_secret' }) | null }> {
    const [made, waits]: [string[], string[]] = [[], []]
    await this.options.areaSettings.look()
    for (const { alert, rule } of this.proposals(areaId)) {
      const value = writeAlert(instead ? { ...rule, tell: [instead.way] } : rule) as Json
      const answer = await this.save(areaId, { alert, rule: value, secrets: instead ? { 0: instead.secret } : {}, replaces: null, reason, by })
      // somebody else has pressed at the same moment
      if (answer.kind === 'refused' && (answer.code === 'unchanged' || answer.code === 'behind')) continue
      if (answer.kind !== 'saved') return { made, waits, refused: answer }
      ;(answer.proposal === null ? made : waits).push(alert)
    }
    return { made, waits, refused: null }
  }

  /** Sends a test by each way, with what is typed and not kept yet. */
  async test(areaId: string, alert: string, tell: readonly AlertWay[], secrets: SecretsOfWays, by: PersonInArea): Promise<TestedWay[] | WrongSecret> {
    const typed = await this.wrongIn(tell, secrets)
    return 'kind' in typed ? typed : await this.options.alerts.test(areaId, alert, tell, { secrets: typed.values, by })
  }

  /** The values by the key of their way, or the first that cannot be right. No message repeats one. */
  private async wrongIn(tell: readonly AlertWay[], secrets: SecretsOfWays): Promise<{ values: Record<string, string> } | WrongSecret> {
    const { settings } = this.options
    const plain = settings.development !== null
    const values: Record<string, string> = {}
    for (const [at, text] of Object.entries(secrets)) {
      const [place, way] = [Number(at), tell[Number(at)]]
      const wrong = (message: string): WrongSecret => ({ kind: 'wrong_secret', place, message })
      if (!way || !needsSecret(way.by)) return wrong('belongs to no way of this alert that needs one')
      const usable = usableAsSecret(text)
      if ('problem' in usable) return wrong(usable.problem)
      const problem = way.by === 'webhook' ? (keyOfSecret(usable.value) === null ? 'is too short to sign with. Take the one that the page makes' : null) : (chatProblem(usable.value, plain) ?? (await closedPlace(usable.value, settings)))
      if (problem !== null) return wrong(problem)
      values[wayKey(way)] = usable.value
    }
    return { values }
  }

  private async keep(tx: AreaTx, areaId: string, alert: string, way: AlertWay, value: string, by: string): Promise<void> {
    const { clock, settings } = this.options
    const [at, key] = [clock.now(), wayKey(way)]
    // the area first, as whoever changes the alert does: otherwise the two wait for each other, and two secrets at the same moment get the same number
    await holdArea(tx)
    const number = await nextAlertSecret(tx, alert, key)
    // whoever checks the signature may take over the new one within a day. An address holds at once
    const oldUntil = way.by === 'webhook' ? new Date(at.getTime() + OLD_SECRET_MS) : null
    await putAlertSecret(tx, { alert, way: key, number, sealed: sealSecret(settings.encryptionKeys, ['alert', areaId, alert, key, String(number)], value), by, at, oldUntil })
    await addAreaEvent(tx, clock, { type: 'alert.secret_stored', v: 1, actor: { kind: 'person', id: by }, details: { alert, by: way.by } })
  }
}

/** What Microsoft has switched off for good in May 2026: nothing that goes there arrives. */
const GONE_IN_TEAMS = /(^|\.)(webhook\.office\.com|outlook\.office(365)?\.com)$/

function chatProblem(address: string, plain: boolean): string | null {
  const url = webhookAddress(address, { plain, takesQuestion: true })
  if (typeof url === 'string') return ADDRESS_WORDS[url]
  return GONE_IN_TEAMS.test(url.hostname) ? 'is one of the old addresses of Teams, which Microsoft has switched off. In the channel, take the workflow "Send webhook alerts to a channel" and copy its address' : null
}
