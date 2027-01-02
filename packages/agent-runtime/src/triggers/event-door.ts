/**
 * Where events of other systems come in. The sender has to show who it is before anything of the event is read: with a signature, or with an
 * access key of the area. Whoever cannot is told nothing, not even whether there is such a start. The operators of the area are told.
 */
import { parseJson } from '@nexgile/agent-spec/json-text'
import type { Clock, Json } from '../contracts/index.ts'
import { SecretUnreadable } from '../secrets/index.ts'
import { addTrouble, getTrigger, type Store } from '../store/index.ts'
import { checkSignature, keyOfSecret, LEAST_SECRET_BYTES, type SignedEvent } from './signature.ts'
import type { HeadersOfStart } from './passed-on.ts'
import type { Starts } from './starts.ts'
import type { StartResult } from './types.ts'

/** Operators hear of the same thing once in this time: anybody can send what is wrong. */
const TELL_AGAIN_MS = 60_000

export interface EventFromSender {
  areaId: string
  /** `refunds.refund.order-returned` */
  trigger: string
  body: Uint8Array
  /** Of the request, for the connections that pass one of them on. A signature covers the body alone, so of an event that is signed nobody reads them. */
  headers?: HeadersOfStart
  proof: ({ kind: 'signature' } & Omit<SignedEvent, 'body'>) | { kind: 'access_key'; keyId: string; /** The sender's name for this event, when it gave one. */ eventId: string | null }
}

/** `not_proven`: nobody knows whether this sender may send this. */
export type EventResult = StartResult | { kind: 'not_proven' }

export interface EventDoorOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  starts: Pick<Starts, 'startByEvent' | 'refuseEvent'>
  /** The secrets that hold for the events of a trigger: one, or two while it is changed. Each rejects with `SecretUnreadable`. */
  secretsOf(areaId: string, trigger: string): ReadonlyArray<() => Promise<readonly string[]>>
}

const WORDS = {
  no_secret: (trigger: string) => `The settings name no secret for it. Write the place of the one that the sender signs with into "areas.<area>.events.${trigger}.secret".`,
  short_secret: () => `Its secret has fewer than ${LEAST_SECRET_BYTES} bytes, and could be guessed. Take a longer one, here and at the sender.`,
  wrong_signature: () => 'The signature is wrong. Perhaps the sender has another secret, something on the way changed the body, or somebody tries.',
  old_time: () => 'The signature is right, and its time is more than five minutes away from the time of this machine. Perhaps a clock is wrong, the event waited on its way, or somebody sent a copy.',
  needs_signature: () => 'The event came with an access key, and this start takes a signature. The file of the workflow says so with "proof".',
  needs_access_key: () => 'The event came with a signature or with nothing, and this start takes an access key. The file of the workflow says so with "proof".',
  // only at an address that the area has set up (event-addresses)
  wrong_key: () => 'The key is wrong, or none came. Perhaps the sender has another one, or somebody tries.',
  wrong_organization: () => 'The message is from another organisation than the one that this address names.',
  no_certificate: () => 'No certificate came with it. Either the sender did not show one, or the proxy in front of the Runtime does not hand it on: "clientCertificateHeader" of the settings file says in which header it does.',
  wrong_certificate: () => 'The certificate is not the one that this address names, and no certificate that it names has issued it for this sender.',
  old_certificate: () => 'The certificate of the sender is not valid today. Whoever runs that system renews it.',
}
export type NotProvenWord = keyof typeof WORDS

/** Tells the operators of an area about events that nobody could prove. */
export class RefusedEvents {
  private readonly told = new Map<string, number>()

  constructor(private readonly options: { store: Store; clock: Pick<Clock, 'now'> }) {}

  /** `words`: in place of the usual ones. */
  async tell(areaId: string, trigger: string, reason: NotProvenWord, words = WORDS[reason](trigger)): Promise<void> {
    const { store, clock } = this.options
    const at = clock.now()
    const key = JSON.stringify([areaId, trigger, reason])
    const last = this.told.get(key)
    if (last !== undefined && at.getTime() - last < TELL_AGAIN_MS) return
    this.told.set(key, at.getTime())
    await store.inArea(areaId, (tx) => addTrouble(tx, { code: 'event.refused', about: { trigger, reason }, message: `An event for "${trigger}" was refused. ${words}`, at }), 'events.tell')
  }
}

export class EventDoor {
  private readonly refused: RefusedEvents

  constructor(private readonly options: EventDoorOptions) {
    this.refused = new RefusedEvents(options)
  }

  /** Whether the settings name a secret for its events. Without one, a start that takes signatures refuses all of them. */
  hasSecret(areaId: string, trigger: string): boolean {
    return this.options.secretsOf(areaId, trigger).length > 0
  }

  /** Rejects with `SecretUnreadable` when the key service is away: the sender comes again later. */
  async take({ areaId, trigger, body, headers, proof }: EventFromSender): Promise<EventResult> {
    const { store, starts } = this.options
    const row = await store.inArea(areaId, (tx) => getTrigger(tx, trigger), 'events.look')
    if (row?.kind !== 'event') return { kind: 'not_proven' }
    const wrong = row.settings.proof === 'access_key' ? (proof.kind === 'access_key' ? null : 'needs_access_key') : proof.kind === 'signature' ? await this.checkSigned(areaId, trigger, { ...proof, body }) : 'needs_signature'
    if (wrong) {
      await this.refused.tell(areaId, trigger, wrong)
      return { kind: 'not_proven' }
    }
    const from = { areaId, trigger, ...(proof.kind === 'signature' ? { id: proof.id, accessKey: null } : { id: proof.eventId, accessKey: proof.keyId, ...(headers && { headers }) }) }
    let input: Json
    try {
      input = parseJson(new TextDecoder('utf-8', { fatal: true }).decode(body))
    } catch {
      return starts.refuseEvent(from, 'no_json', 'The body of the event is not JSON in UTF-8.')
    }
    return starts.startByEvent({ ...from, input })
  }

  private async checkSigned(areaId: string, trigger: string, event: SignedEvent): Promise<NotProvenWord | null> {
    const places = this.options.secretsOf(areaId, trigger)
    if (places.length === 0) return 'no_secret'
    const read = await Promise.allSettled(places.map((place) => place()))
    const keys = read.flatMap((one) => (one.status === 'fulfilled' ? one.value.map(keyOfSecret) : []))
    const long = keys.filter((key) => key !== null)
    const found = checkSignature(event, long, this.options.clock.now())
    if (found === 'right') return null
    if (found === 'old') return 'old_time'
    for (const one of read) if (one.status === 'rejected' && !(one.reason instanceof SecretUnreadable && one.reason.code !== 'away')) throw one.reason
    // That a secret cannot be read, the operators know from whoever reads it
    return long.length < keys.length ? 'short_secret' : 'wrong_signature'
  }
}
