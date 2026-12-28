/**
 * What an administrator says about the programs that an area calls (OPN-2): which address hears of what, at which hosts the start of a run may
 * name an address, with which secret the calls are signed, and what is sent once more. Each change has a reason, which stands in the record.
 */
import { randomBytes } from 'node:crypto'
import type { Clock } from '../contracts/index.ts'
import { type InsideRules, wayTo } from '../http/inside.ts'
import { addAreaEvent, type RuntimeKeys } from '../record/index.ts'
import type { AreaSecrets } from '../secrets/area-secrets.ts'
import { isReference } from '../secrets/places.ts'
import { openSecret, sealSecret } from '../secrets/stored.ts'
import {
  addRunWebhook, addWebhook, type AreaActor, type AreaTx, changeWebhook, getWebhook, getWebhookCall, type ListedCall, type ListedWebhook, listWebhookCalls, listWebhooks, listWebhookSecrets, lockWebhooks, nextSecretNumber, noteTestCall,
  putWebhookSecret, removeWebhook, sendCallAgain, type Store, switchWebhook, type WebhookKind, type WebhookRow, type WebhookSecret,
} from '../store/index.ts'
import { keyOfSecret, LEAST_SECRET_BYTES } from '../triggers/signature.ts'
import { ADDRESS_WORDS, webhookAddress, webhookHost } from './address.ts'
import { CALLED_FOR, type CalledFor } from './said.ts'
import { type Answered, sendSigned, type SendDeps } from './send.ts'

/** So long a call is signed with the secret of before too. */
export const OLD_SECRET_MS = 24 * 3_600_000
/** Of addresses and hosts together, in one area. */
export const MOST_WEBHOOKS = 100

export type SecretService = 'vault' | 'aws' | 'azure'
/** Null: the Runtime makes one itself. */
export type GivenSecret = { service: SecretService; reference: string } | null
type By = { reason: string; actor: AreaActor & { id: string } }

/** `field`: what in the request is wrong. The words are part of the answer, so they stay as they are. */
export type WebhookRefusal = 'address_wrong' | 'host_wrong' | 'host_inside' | 'host_never' | 'events_wrong' | 'secret_wrong' | 'there_already' | 'too_many' | 'not_there' | 'changed' | 'not_again'
export type WebhookRefused = { kind: 'refused'; reason: WebhookRefusal; field: string | null; message: string }
/** `secret`: shown once, and only when the Runtime has made it. */
export type Changed = { kind: 'done'; id: string; secret: string | null } | WebhookRefused

export interface WebhookDeskDeps {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  secrets: Pick<AreaSecrets, 'readPlace'>
  sending: Omit<SendDeps, 'now'>
  /** Development: also plain http. */
  plain: boolean
}

const refused = (reason: WebhookRefusal, field: string | null, message: string): WebhookRefused => ({ kind: 'refused', reason, field, message })
const NOT_THERE = refused('not_there', null, 'There is no such address in this area.')
const CHANGED = refused('changed', null, 'Somebody has changed this in the meantime. Nothing was written: look at it again.')

export class WebhookDesk {
  constructor(private readonly deps: WebhookDeskDeps) {}

  async list(areaId: string): Promise<ListedWebhook[]> {
    return await this.deps.store.inArea(areaId, (tx) => listWebhooks(tx, this.deps.clock.now()), 'webhooks.list')
  }

  async calls(areaId: string, by: Parameters<typeof listWebhookCalls>[1]): Promise<ListedCall[]> {
    return await this.deps.store.inArea(areaId, (tx) => listWebhookCalls(tx, by), 'webhooks.calls')
  }

  /** An address that hears of what happens in the area. */
  async add(areaId: string, given: { address: string; events: readonly string[]; workflows: readonly string[] | null; withOutput: boolean; secret: GivenSecret } & By): Promise<Changed> {
    const url = await this.addressOf(given.address)
    if ('kind' in url) return url
    const events = eventsOf(given.events)
    if (events === null) return EVENTS_WRONG
    return await this.put(areaId, { kind: 'address', address: url.href, events, workflows: given.workflows && [...new Set(given.workflows)].sort(), withOutput: given.withOutput }, given)
  }

  /** A host at which the start of a run may name an address. */
  async allowHost(areaId: string, given: { host: string; secret: GivenSecret } & By): Promise<Changed> {
    const host = webhookHost(given.host)
    if (host === null) return refused('host_wrong', 'host', 'is no host such as erp.example.com')
    const closed = await this.closed(new URL(`https://${host}`), 'host')
    return closed ?? (await this.put(areaId, { kind: 'host', address: host, events: [], workflows: null, withOutput: false }, given))
  }

  /** `seen`: the version that the person has before them. */
  async change(areaId: string, id: string, { events: given, workflows, withOutput, seen, reason, actor }: { events: readonly string[]; workflows: readonly string[] | null; withOutput: boolean; seen: number } & By): Promise<Changed> {
    const events = eventsOf(given)
    if (events === null) return EVENTS_WRONG
    return await this.inPlace(areaId, id, seen, async (tx, row, at) => {
      if (row.kind === 'host') return NOT_THERE
      const next = { events, workflows: workflows && [...new Set(workflows)].sort(), withOutput }
      await changeWebhook(tx, id, next, at)
      await addAreaEvent(tx, this.deps.clock, { type: 'webhook.changed', v: 1, actor, details: { webhook: id, address: row.address, ...next, before: { events: row.events, workflows: row.workflows, withOutput: row.withOutput }, reason } })
      return { kind: 'done', id, secret: null }
    })
  }

  async switch(areaId: string, id: string, { on, seen, reason, actor }: { on: boolean; seen: number } & By): Promise<Changed> {
    return await this.inPlace(areaId, id, seen, async (tx, row, at) => {
      if ((row.offAt === null) !== on) {
        await switchWebhook(tx, id, on ? null : { at, why: 'person' })
        await addAreaEvent(tx, this.deps.clock, { type: on ? 'webhook.switched_on' : 'webhook.switched_off', v: 1, actor, details: { webhook: id, address: row.address, reason } })
      }
      return { kind: 'done', id, secret: null }
    })
  }

  async remove(areaId: string, id: string, { reason, actor }: By): Promise<Changed> {
    return await this.inPlace(areaId, id, null, async (tx, row, at) => {
      await removeWebhook(tx, id, at)
      await addAreaEvent(tx, this.deps.clock, { type: 'webhook.removed', v: 1, actor, details: { webhook: id, kind: row.kind, address: row.address, reason } })
      return { kind: 'done', id, secret: null }
    })
  }

  /** The one before holds too for a day, so that the receiver has time to change. */
  async renew(areaId: string, id: string, { secret, seen, reason, actor }: { secret: GivenSecret; seen: number } & By): Promise<Changed> {
    const wrong = await this.wrongSecret(areaId, secret)
    if (wrong) return wrong
    return await this.inPlace(areaId, id, seen, async (tx, row, at) => {
      const oldUntil = new Date(at.getTime() + OLD_SECRET_MS)
      const made = await this.putSecret(tx, id, secret, { at, oldUntil })
      await changeWebhook(tx, id, row, at)
      await addAreaEvent(tx, this.deps.clock, { type: 'webhook.secret_renewed', v: 1, actor, details: { webhook: id, address: row.address, source: secret?.service ?? 'stored', oldUntil: oldUntil.toISOString(), reason } })
      return { kind: 'done', id, secret: made }
    })
  }

  /** Sends a test at once, which says nothing of any run, and waits for the answer. For a host, `address` is one there. */
  async test(areaId: string, id: string, { address, actor }: { address?: string; actor: AreaActor & { id: string } }): Promise<({ kind: 'answered' } & Answered) | WebhookRefused> {
    const { store, clock, sending } = this.deps
    const row = await store.inArea(areaId, (tx) => getWebhook(tx, { id }), 'webhooks.get')
    if (!row) return NOT_THERE
    let url: URL | WebhookRefused
    if (row.kind === 'address') url = new URL(row.address)
    else {
      url = await this.addressOf(address ?? '')
      if ('kind' in url) return url
      if (url.host !== row.address) return refused('address_wrong', 'address', `is not at the host ${row.address}`)
    }
    const callId = Bun.randomUUIDv7()
    const at = clock.now()
    const keys = await this.keysOf(areaId, id)
    const body = JSON.stringify({ type: 'test', timestamp: at.toISOString(), data: { area: areaId, words: 'This is a test. Somebody has pressed "Send a test", and no run has anything to do with it.' } })
    const answered = keys === null ? { status: null, code: 'secret', tookMs: 0, isTaken: false, isGone: false, waitMs: null } : await sendSigned({ ...sending, now: () => clock.now() }, { id: callId, url, body, keys })
    await store.inArea(areaId, async (tx) => {
      if ((await getWebhook(tx, { id })) === null) return
      await noteTestCall(tx, { id: callId, webhookId: id, event: 'test', at, ...answered })
      await addAreaEvent(tx, clock, { type: 'webhook.tested', v: 1, actor, details: { webhook: id, address: url.href, status: answered.status, code: answered.code } })
    }, 'webhooks.tested')
    return { kind: 'answered', ...answered }
  }

  /** The same call once more, with the same number: a receiver that has it already knows it again. */
  async again(areaId: string, callId: string, actor: AreaActor & { id: string }): Promise<Changed> {
    const { store, clock } = this.deps
    return await store.inArea(areaId, async (tx): Promise<Changed> => {
      const call = await getWebhookCall(tx, callId)
      if (!call) return refused('not_there', null, 'There is no such call in this area.')
      if (!(await sendCallAgain(tx, callId, clock.now()))) return refused('not_again', null, call.state === 'waits' ? 'This call waits already, and is tried again by itself.' : 'This call cannot be sent again: it was a test, or its address is off or was removed.')
      await addAreaEvent(tx, clock, { type: 'webhook.sent_again', v: 1, actor, details: { call: callId, webhook: call.webhookId, run: call.runId, event: call.event } })
      return { kind: 'done', id: callId, secret: null }
    }, 'webhooks.again')
  }

  /** The address that the start of a run names. `add` writes it down in the transaction that makes the run. */
  async forRun(areaId: string, given: { address: string; events: readonly string[] | undefined }): Promise<{ kind: 'taken'; address: string; add(tx: AreaTx, runId: string): Promise<boolean> } | WebhookRefused> {
    const events = eventsOf(given.events ?? CALLED_FOR)
    const host = await this.hostOf(areaId, given.address)
    if (host.kind === 'refused') return { ...host, field: 'webhook.address' }
    if (events === null) return { ...EVENTS_WRONG, field: 'webhook.events' }
    return { kind: 'taken', address: host.address, add: async (tx, runId) => {
      const now = await getWebhook(tx, { id: host.webhookId })
      if (now?.offAt !== null) return false
      await addRunWebhook(tx, { runId, webhookId: host.webhookId, address: host.address, events })
      return true
    } }
  }

  /** An address that somebody outside names, at a host that an administrator has allowed for this. `question`: what follows the "?", with it, for whoever keeps it as a secret. */
  async hostOf(areaId: string, address: string, { takesQuestion = false } = {}): Promise<{ kind: 'taken'; address: string; question: string; webhookId: string } | WebhookRefused> {
    const url = webhookAddress(address, { ...this.deps, takesQuestion })
    if (typeof url === 'string') return refused('address_wrong', null, ADDRESS_WORDS[url])
    const found = await this.deps.store.inArea(areaId, (tx) => getWebhook(tx, { kind: 'host', address: url.host }), 'webhooks.host')
    if (!found || found.offAt !== null) return refused('host_wrong', null, `is at the host ${url.host}, which this area does not allow for the start of a run. An administrator allows it on the page "For programs"`)
    const { search: question } = url
    url.search = ''
    return { kind: 'taken', address: url.href, question, webhookId: found.id }
  }

  /** What signs the calls of this address now. Null: the secret that holds cannot be read, and the operators hear why. */
  async keysOf(areaId: string, webhookId: string): Promise<Uint8Array[] | null> {
    const { store, clock, keys: runtimeKeys, secrets } = this.deps
    const rows = await store.inArea(areaId, (tx) => listWebhookSecrets(tx, webhookId, clock.now()), 'webhooks.secrets')
    const keys: Uint8Array[] = []
    for (const [index, row] of rows.entries()) {
      const key = await this.valueOf(areaId, webhookId, row, { runtimeKeys, secrets }).then(keyOfSecret, () => null)
      if (key !== null) keys.push(key)
      else if (index === 0) return null
    }
    return keys.length === 0 ? null : keys
  }

  private async valueOf(areaId: string, webhookId: string, row: WebhookSecret, { runtimeKeys, secrets }: { runtimeKeys: RuntimeKeys; secrets: WebhookDeskDeps['secrets'] }): Promise<string> {
    if (row.source === 'stored') return openSecret(runtimeKeys, ['webhook', areaId, webhookId, String(row.number)], row)
    return await secrets.readPlace(areaId, `webhook ${webhookId}`, row, 'the calls to its address wait')
  }

  private async addressOf(text: string): Promise<URL | WebhookRefused> {
    const url = webhookAddress(text, this.deps)
    if (typeof url === 'string') return refused('address_wrong', 'address', ADDRESS_WORDS[url])
    return (await this.closed(url, 'address')) ?? url
  }

  /** Said at once when somebody writes the address down, and looked at again before each call. A name that nobody knows now may be known tomorrow. */
  private async closed(url: URL, field: string): Promise<WebhookRefused | null> {
    const way = await wayTo(url, this.deps.sending.inside)
    if (way.kind === 'open' || way.why === 'unknown') return null
    if (way.why === 'never') return refused('host_never', field, `leads to a place that the Runtime never calls`)
    return refused('host_inside', field, `is in your own network. Whoever runs the installation allows that: network.insideHosts: [${url.hostname}] in the settings of the Runtime`)
  }

  private async put(areaId: string, row: Pick<WebhookRow, 'kind' | 'address' | 'events' | 'workflows' | 'withOutput'>, { secret, reason, actor }: { secret: GivenSecret } & By): Promise<Changed> {
    const wrong = await this.wrongSecret(areaId, secret)
    if (wrong) return wrong
    const { store, clock } = this.deps
    return await store.inArea(areaId, async (tx): Promise<Changed> => {
      await lockWebhooks(tx)
      const at = clock.now()
      if ((await listWebhooks(tx, at)).length >= MOST_WEBHOOKS) return refused('too_many', null, `An area has ${MOST_WEBHOOKS} addresses and hosts at most.`)
      const id = Bun.randomUUIDv7()
      if (!(await addWebhook(tx, { ...row, id, by: actor.id, at }))) return refused('there_already', FIELD_OF[row.kind], 'is in the list already')
      const made = await this.putSecret(tx, id, secret, { at, oldUntil: at })
      const { kind, ...rest } = row
      await addAreaEvent(tx, clock, { type: kind === 'address' ? 'webhook.added' : 'webhook.host_allowed', v: 1, actor, details: { webhook: id, ...(kind === 'address' ? rest : { host: row.address }), source: secret?.service ?? 'stored', reason } })
      return { kind: 'done', id, secret: made }
    }, 'webhooks.add')
  }

  private async inPlace(areaId: string, id: string, seen: number | null, work: (tx: AreaTx, row: WebhookRow, at: Date) => Promise<Changed>): Promise<Changed> {
    return await this.deps.store.inArea(areaId, async (tx): Promise<Changed> => {
      const row = await getWebhook(tx, { id }, { hold: true })
      if (!row) return NOT_THERE
      if (seen !== null && row.version !== seen) return CHANGED
      return await work(tx, row, this.deps.clock.now())
    }, 'webhooks.change')
  }

  /** Answers the secret when the Runtime has made it. */
  private async putSecret(tx: AreaTx, webhookId: string, given: GivenSecret, times: { at: Date; oldUntil: Date }): Promise<string | null> {
    const number = await nextSecretNumber(tx, webhookId)
    if (given) {
      await putWebhookSecret(tx, webhookId, { number, source: given.service, reference: given.reference }, times)
      return null
    }
    const made = `whsec_${randomBytes(32).toString('base64')}`
    await putWebhookSecret(tx, webhookId, { number, source: 'stored', ...sealSecret(this.deps.keys, ['webhook', tx.area, webhookId, String(number)], made) }, times)
    return made
  }

  /** One that lies in a key service is read once now: else nobody would hear of a wrong path before the first call. */
  private async wrongSecret(areaId: string, given: GivenSecret): Promise<WebhookRefused | null> {
    if (given === null) return null
    if (!isReference(given.service, given.reference)) return refused('secret_wrong', 'secret', 'is no place in this key service')
    try {
      const value = await this.deps.secrets.readPlace(areaId, 'webhook', { source: given.service, reference: given.reference }, 'the address was not added')
      return keyOfSecret(value) === null ? refused('secret_wrong', 'secret', `has fewer than ${LEAST_SECRET_BYTES} bytes there. Whoever sees one call can try short ones at home`) : null
    } catch (error) {
      return refused('secret_wrong', 'secret', `cannot be read there: ${error instanceof Error ? error.message : 'the key service does not answer'}`)
    }
  }
}

const FIELD_OF: Record<WebhookKind, string> = { address: 'address', host: 'host' }
const EVENTS_WRONG = refused('events_wrong', 'events', `names nothing, or something else than ${CALLED_FOR.join(', ')}`)
/** In the order of `CALLED_FOR`. Null: there is none, or one that nobody knows. */
const eventsOf = (given: readonly string[]): CalledFor[] | null => (given.length > 0 && given.every((one) => (CALLED_FOR as readonly string[]).includes(one)) ? CALLED_FOR.filter((one) => given.includes(one)) : null)
