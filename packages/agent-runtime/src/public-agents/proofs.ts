/**
 * How a visitor proves who they are (#2177): with a code that goes to the email address in the data, or with a number that stands there and that
 * only this person knows. Until then nothing of the data goes anywhere, and nobody hears whether it is there.
 *
 * The true address and the true number are not written down here, only a digest of them with a key of the Runtime. A proof belongs to one visitor
 * and holds for a day: for an address with every tool, for a number with the tool that asked for it.
 */
import { randomInt, timingSafeEqual } from 'node:crypto'
import { isForVisitors, languageFor, type PublicAgent, type PublicProof } from '@nexgile/agent-spec/public-agents'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { digitsIn } from '@nexgile/agent-spec/signs'
import type { Clock, Json, RunScope } from '../contracts/index.ts'
import { isForTests } from '../for-tests/index.ts'
import type { VisitorDesk, VisitorOfAgent } from '../gateway/parts.ts'
import { keyedDigests } from '../ledger/keyed-digest.ts'
import { dayOf } from '../ledger/window.ts'
import type { MailDesigns } from '../mail-designs/index.ts'
import type { Mailer } from '../people/mail/mailer.ts'
import { codeOf } from '../people/mail/outbox.ts'
import { replyToOf } from '../people/mail/reply.ts'
import type { RuntimeKeys } from '../record/index.ts'
import {
  addPublicProof, type AreaTx, changePublicProof, countPublic, getArea, getPublicAgent, getPublicProof, getPublicVisitor, hasProven, listChatAgents, listOpenProofs, notePublicQuestion, type PublicProofRow, readPublicCount, type Store, visitorOfRun,
  type VisitorOfRun,
} from '../store/index.ts'
import { openSecret, sealSecret } from '../secrets/stored.ts'
import { CODE_MS, MINUTE, MOST_CODES, MOST_TRIES, MOST_WRONG, NEXT_CODE_MS, PROVEN_MS } from './limits.ts'
import { plainDigest } from './network.ts'
import { codeForVisitor } from './words.ts'

export interface ProofDeps {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  /** Null: there is no mail server, so nobody gets a code. */
  mailer: Pick<Mailer, 'send'> | null
  designs?: Pick<MailDesigns, 'of'>
  releases: { load(areaId: string, digest: string): Promise<AgentPackage | null> }
  log: { warn(event: string, details: Record<string, string | number | null>): void }
}

/** What the window asks for. */
export interface ProofAsked {
  id: string
  kind: PublicProofRow['kind']
  /** What stands above the field for a number, in the language of the visitor. Null: it is a code. */
  label: string | null
  /** From then on another code can be sent. */
  nextAt: Date | null
}
/** `wrong`: `left` more tries. `over`: this code, or this field, opens nothing any more. `wait`: no more today. */
export type Typed = { kind: 'proven' } | { kind: 'wrong'; left: number } | { kind: 'over' } | { kind: 'wait' } | { kind: 'unknown' }
export type SentAgain = { kind: 'sent'; nextAt: Date } | { kind: 'wait'; until: Date } | { kind: 'unknown' }

const isSame = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
/**
 * An address and a number as people write them: with blanks, with dots, in capitals. Most copy them out of an email or a letter, where a number has the
 * hyphen of a printer (`K‑5512`), and signs come along that nobody sees.
 */
export const plainValue = (kind: PublicProofRow['kind'], value: string): string => {
  const seen = value.replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '').normalize('NFKC')
  return kind === 'email' ? seen.trim().toLowerCase() : seen.replace(/[\s.\p{Pd}\u2212/]/gu, '').toUpperCase()
}

export class VisitorProofs implements VisitorDesk {
  private readonly digests: ReturnType<typeof keyedDigests>
  /** What nobody waits for: an email on its way. */
  private readonly sending = new Set<Promise<void>>()

  constructor(private readonly deps: ProofDeps) {
    this.digests = keyedDigests(deps.keys, 'visitors: what they prove')
  }

  async idle(): Promise<void> {
    while (this.sending.size > 0) await Promise.all(this.sending)
  }

  async of({ areaId, runId }: Pick<RunScope, 'areaId' | 'runId'>): Promise<VisitorOfRun | null> {
    return await this.deps.store.inArea(areaId, (tx) => visitorOfRun(tx, runId), 'public.visitor')
  }

  async hasProven(visitor: VisitorOfAgent, { areaId, tool, proof, value }: { areaId: string; tool: string; proof: PublicProof; value: Json | undefined }): Promise<boolean> {
    const { store, clock } = this.deps
    const kind = proof.email === undefined ? 'number' : 'email'
    const given = typeof value === 'string' || typeof value === 'number' ? plainValue(kind, String(value)) : ''
    const values = given === '' ? [] : this.valuesOf(kind, tool, given)
    const now = clock.now()
    const asked = await store.inArea(areaId, async (tx): Promise<{ id: string } | null | 'asked'> => {
      if (values.length > 0 && (await hasProven(tx, visitor.id, { kind, tool: kind === 'number' ? tool : null, values, since: new Date(now.getTime() - PROVEN_MS) }))) return null
      const open = (await listOpenProofs(tx, visitor.id, visitor.conversation)).find((one) => one.tool === tool)
      const [first = null] = values
      // the agent has asked once more before the visitor has typed anything
      if (open && open.value === first && now.getTime() - (open.sentAt ?? open.createdAt).getTime() < CODE_MS) return 'asked'
      const id = Bun.randomUUIDv7()
      await addPublicProof(tx, { id, visitorId: visitor.id, conversation: visitor.conversation, tool, kind, value: first, address: kind === 'email' && first !== null ? sealAddress(this.deps.keys, areaId, id, String(value).trim()) : null, at: now })
      return { id }
    }, 'public.proof_asked')
    if (asked === null) return true
    // whoever waits for the model could tell from the time of an email whether there was somebody to write to
    if (asked !== 'asked' && kind === 'email') this.later(this.sendCode(areaId, { visitorId: visitor.id, proofId: asked.id }))
    return false
  }

  async noteRead({ conversation, turn }: VisitorOfAgent, { areaId, isNothing }: { areaId: string; isNothing: boolean }): Promise<void> {
    const at = this.deps.clock.now()
    await this.deps.store.inArea(areaId, (tx) => notePublicQuestion(tx, { conversation, turn, said: isNothing ? 'nothing_found' : 'found', at }), 'public.read')
  }

  /** What the window of a conversation asks for at this moment. */
  async asked(tx: AreaTx, { visitorId, conversation, open, language }: { visitorId: string; conversation: string; open: PublicAgent; language: string }): Promise<ProofAsked[]> {
    return (await listOpenProofs(tx, visitorId, conversation)).map((one) => {
      const asks = open.tools.find(({ use }) => use === one.tool)?.proof?.asks
      const label = one.kind === 'number' ? (asks?.[languageFor(open, [language])] ?? Object.values(asks ?? {})[0] ?? null) : null
      return { id: one.id, kind: one.kind, label, nextAt: one.kind === 'email' ? new Date((one.sentAt ?? one.createdAt).getTime() + NEXT_CODE_MS) : null }
    })
  }

  /** What a visitor has typed. `network`: the digest of today. */
  async type(areaId: string, { visitorId, publicId, proofId, typed, network }: { visitorId: string; publicId: string; proofId: string; typed: string; network: string }): Promise<Typed> {
    const { store, clock } = this.deps
    return await store.inArea(areaId, async (tx): Promise<Typed> => {
      const row = await getPublicProof(tx, visitorId, proofId, { hold: true })
      if (!row) return { kind: 'unknown' }
      if (row.state === 'proven') return { kind: 'proven' }
      if (row.state === 'closed') return { kind: 'over' }
      const now = clock.now()
      const day = dayOf(now, (await getArea(tx))!.timeZone)
      const about = { publicId, day, what: 'wrong' as const }
      const whose = [{ who: `visitor ${visitorId}`, most: MOST_WRONG.visitor }, { who: `network ${network}`, most: MOST_WRONG.network }, ...(row.value === null ? [] : [{ who: `value ${row.value}`, most: MOST_WRONG.value }])]
      for (const { who, most } of whose) if ((await readPublicCount(tx, { ...about, who })) >= most) return { kind: 'wait' }
      const isRight = row.kind === 'email'
        ? row.code !== null && row.sentAt !== null && now.getTime() - row.sentAt.getTime() < CODE_MS && isSame(row.code, this.codeDigest(row.id, digitsIn(typed)))
        : row.value !== null && this.valuesOf('number', row.tool, plainValue('number', typed)).some((one) => isSame(one, row.value!))
      if (isRight) {
        await changePublicProof(tx, row.id, { ...row, code: null, address: null, state: 'proven', provenAt: now })
        return { kind: 'proven' }
      }
      for (const { who } of whose) await countPublic(tx, { ...about, who })
      await countPublic(tx, about)
      const tries = row.tries + 1
      const isOver = tries >= MOST_TRIES
      await changePublicProof(tx, row.id, { ...row, tries, ...(isOver && { code: null, address: null, state: 'closed' }) })
      return isOver ? { kind: 'over' } : { kind: 'wrong', left: MOST_TRIES - tries }
    }, 'public.proof_typed')
  }

  /** One more code to the same address. The answer is the same when there is nobody to write to. */
  async again(areaId: string, { visitorId, proofId }: { visitorId: string; proofId: string }): Promise<SentAgain> {
    const { store, clock } = this.deps
    const found = await store.inArea(areaId, async (tx): Promise<SentAgain> => {
      const row = await getPublicProof(tx, visitorId, proofId, { hold: true })
      if (!row || row.kind !== 'email' || row.state !== 'open') return { kind: 'unknown' }
      const now = clock.now()
      const next = new Date((row.sentAt ?? row.createdAt).getTime() + NEXT_CODE_MS)
      if (next > now) return { kind: 'wait', until: next }
      await changePublicProof(tx, row.id, { ...row, sentAt: now, code: null, tries: 0 })
      return { kind: 'sent', nextAt: new Date(now.getTime() + NEXT_CODE_MS) }
    }, 'public.code_again')
    if (found.kind === 'sent') this.later(this.sendCode(areaId, { visitorId, proofId }))
    return found
  }

  private valuesOf(kind: PublicProofRow['kind'], tool: string, value: string): string[] {
    // of an address, the proof is that somebody reads its mailbox: that holds for every tool
    return this.digests(plainDigest(kind, kind === 'email' ? '' : tool, value)).map(({ digest }) => digest)
  }
  private codeDigest(id: string, code: string): string {
    return this.digests(plainDigest('code', id, code))[0].digest
  }

  private later(work: Promise<void>): void {
    const one = work
      .catch((error: unknown) => this.deps.log.warn('public_code_failed', { problem: codeOf(error) }))
      .finally(() => void this.sending.delete(one))
    this.sending.add(one)
  }

  /** Writes to the address that stands in the data, and to no other. Nobody waits for it, and nobody hears whether there was one. */
  private async sendCode(areaId: string, { visitorId, proofId }: { visitorId: string; proofId: string }): Promise<void> {
    const { store, clock, keys, mailer, designs } = this.deps
    const code = String(randomInt(1_000_000)).padStart(6, '0')
    const ready = await store.inArea(areaId, async (tx) => {
      const row = await getPublicProof(tx, visitorId, proofId, { hold: true })
      if (row?.state !== 'open' || row.address === null || row.value === null) return null
      const visitor = await getPublicVisitor(tx, visitorId)
      const agent = visitor && (await getPublicAgent(tx, { id: visitor.publicId }))
      const [active] = agent ? await listChatAgents(tx, agent) : []
      if (!visitor || !agent || agent.state !== 'open' || !active) return null
      const now = clock.now()
      const area = (await getArea(tx))!
      const about = { publicId: agent.id, day: dayOf(now, area.timeZone), what: 'codes' as const }
      // nobody's mailbox is filled by whoever types their order number again and again
      if ((await countPublic(tx, { ...about, who: `value ${row.value}`, most: MOST_CODES.value })) === null) return null
      if ((await countPublic(tx, { ...about, who: `visitor ${visitorId}`, most: MOST_CODES.visitor })) === null) return null
      await countPublic(tx, about)
      await changePublicProof(tx, row.id, { ...row, code: this.codeDigest(row.id, code), sentAt: now })
      return { address: openAddress(keys, areaId, row), agent, language: visitor.language, digest: active.releaseDigest, isTest: isForTests(area), replyTo: replyToOf(area) }
    }, 'public.code')
    if (!ready) return
    if (mailer === null) return void this.deps.log.warn('public_code_failed', { problem: 'no_mail_server' })
    const open = (await this.deps.releases.load(areaId, ready.digest))?.agents[ready.agent.agent]
    if (!open || !isForVisitors(open)) return
    const language = languageFor(open.chat.public, [ready.language])
    const id = Bun.randomUUIDv7()
    const mail = codeForVisitor({ language, code, minutes: CODE_MS / MINUTE, name: open.chat.public.texts[language]!.name, id, isForTests: ready.isTest, replyTo: ready.replyTo }, (await designs?.of(areaId, null)) ?? null)
    await mailer.send({ ...mail, to: ready.address })
  }
}

const placeOf = (areaId: string, id: string) => ['public_proof', areaId, id] as const
/** With the name of its key in front. It is good for an hour, so no old key is kept for it. */
function sealAddress(keys: RuntimeKeys, areaId: string, id: string, address: string): string {
  const { ciphertext, keyId } = sealSecret(keys, placeOf(areaId, id), address)
  return `${Buffer.from(ciphertext).toString('base64')}.${keyId}`
}
function openAddress(keys: RuntimeKeys, areaId: string, { id, address }: Pick<PublicProofRow, 'id' | 'address'>): string {
  const [bytes, ...keyId] = address!.split('.')
  return openSecret(keys, placeOf(areaId, id), { ciphertext: new Uint8Array(Buffer.from(bytes!, 'base64')), keyId: keyId.join('.') })
}
