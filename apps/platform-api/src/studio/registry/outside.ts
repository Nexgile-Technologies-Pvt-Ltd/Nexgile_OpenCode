/**
 * Agents that run on other platforms (LIB-1): somebody writes down what each one is for, who answers for it, which data it sees and until when
 * the contract runs, by hand or out of its card of the A2A protocol. Studio never gives such an agent work. It only asks its card each hour.
 */
import type { OrgTx } from '@nexgile/db'
import { secretsInWords } from '@nexgile/agent-spec/secrets'
import {
  STUDIO_REGISTRY_LIMITS as L, type StudioCardAsk, type StudioCardProblem, type StudioCardRead, type StudioOutsideChange, type StudioOutsideInput, type StudioOutsidePage, type StudioRegistryConflict,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { person } from '../projects/store.ts'
import { findCard, readCard, type CardRules } from './card.ts'
import { outsideItem } from './list.ts'
import { checkPlaces, ownerColumns, record, registryOf, spelled, type RegistryEnv, type Writer } from './notes.ts'
import * as db from './store.ts'

type Fields = z.output<typeof StudioOutsideChange>

const noAgent = () => new ApiError('not_found', 'There is no such agent of another platform.')

/** Everybody of the organisation reads these words, and a key in them would be everybody's. */
function refuseSecrets(input: Omit<Fields, 'revision'>): void {
  for (const field of ['name', 'platform', 'address', 'purpose', 'sees', 'cardAddress'] as const) {
    if (secretsInWords(input[field] ?? '').length > 0) {
      throw new ApiError('validation_failed', 'A password or a key stands in this field. Everybody of the organisation could read it.', { details: { field, reason: 'secret' } })
    }
  }
}

export async function outsidePage(tx: OrgTx, id: string): Promise<StudioOutsidePage> {
  const row = await db.findOutside(tx, id)
  if (!row) throw noAgent()
  const folders = new Map((await db.listFolders(tx)).map((folder) => [folder.id, folder.name]))
  return {
    item: outsideItem(row, folders), card: await db.cardOf(tx, id),
    addedBy: person(row.createdBy, row.createdByName), addedAt: row.createdAt.toISOString(), changedBy: person(row.changedBy, row.changedByName), changedAt: row.changedAt.toISOString(),
  }
}

export async function addOutside(env: RegistryEnv, tx: OrgTx, by: Writer, { owner, folder, tags, ...fields }: z.output<typeof StudioOutsideInput>): Promise<StudioOutsidePage> {
  refuseSecrets(fields)
  await db.lockRegistry(tx)
  if ((await db.countOutside(tx)) >= L.outside) throw new ApiError('limit_reached', `The list has room for ${L.outside} agents of other platforms.`, { details: { limit: 'studio_registry_outside', max: L.outside } })
  await checkPlaces(tx, folder, owner)
  const id = Bun.randomUUIDv7()
  await db.insertOutside(tx, id, { ...fields, folderId: folder, ...ownerColumns(owner), tags: await spelled(tx, tags) }, by.userId, new Date(env.now()))
  await record(env, tx, by, 'studio.registry.outside_changed', registryOf(tx), { outsideId: id, change: 'added', hasCard: fields.cardAddress !== null })
  return outsidePage(tx, id)
}

export async function changeOutside(env: RegistryEnv, tx: OrgTx, by: Writer, id: string, { revision, ...fields }: Fields): Promise<StudioOutsidePage> {
  refuseSecrets(fields)
  await db.lockRegistry(tx)
  const now = await db.findOutside(tx, id)
  if (!now) throw noAgent()
  if ((Object.keys(fields) as Array<keyof typeof fields>).every((field) => now[field] === fields[field])) return outsidePage(tx, id)
  if (now.revision !== revision) {
    const details: StudioRegistryConflict = { reason: 'changed', agents: [{ name: now.name, by: person(now.changedBy, now.changedByName) }], total: 1 }
    throw new ApiError('conflict', 'Somebody changed this agent meanwhile. Nothing of yours was saved. Look at what is there now, then do it again.', { details })
  }
  await db.updateOutside(tx, id, fields, by.userId, new Date(env.now()))
  await record(env, tx, by, 'studio.registry.outside_changed', registryOf(tx), { outsideId: id, change: 'changed', hasCard: fields.cardAddress !== null })
  return outsidePage(tx, id)
}

export async function deleteOutside(env: RegistryEnv, tx: OrgTx, by: Writer, id: string): Promise<void> {
  await db.lockRegistry(tx)
  const now = await db.findOutside(tx, id)
  if (!now) throw noAgent()
  await db.deleteOutside(tx, id)
  await record(env, tx, by, 'studio.registry.outside_changed', registryOf(tx), { outsideId: id, change: 'deleted', hasCard: now.cardAddress !== null })
}

const WHY: Record<StudioCardProblem, string> = {
  not_reached: 'Nobody answers at this address. Look whether it is right, or put in the text of the card.',
  not_allowed: 'Studio does not ask this address, because it leads into a private network. Put in the text of the card instead.',
  sign_in: 'Whoever asks at this address has to sign in. Put in the text of the card instead.',
  not_found: 'There is no card at this address. Look whether it is right, or put in the text of the card.',
  no_card: 'What is there is no card of the A2A protocol: a card has a name and an address where the agent takes work.',
  too_large: `The card is larger than ${L.card / 1024} KB.`,
}

/** What a card says, for the form in which a person adds an agent. Nothing is kept. No transaction is open while the address is asked. */
export async function showCard(ask: z.output<typeof StudioCardAsk>, rules: CardRules): Promise<StudioCardRead> {
  const refuse = (reason: StudioCardProblem) => new ApiError('validation_failed', WHY[reason], { details: { field: 'card' in ask ? 'card' : 'address', reason } })
  if ('card' in ask) {
    const card = readCard(ask.card)
    if (!card) throw refuse('no_card')
    return { card, cardAddress: null }
  }
  const found = await findCard(ask.address, rules)
  if (!found.ok) throw refuse(found.problem)
  return { card: found.card, cardAddress: found.at }
}
