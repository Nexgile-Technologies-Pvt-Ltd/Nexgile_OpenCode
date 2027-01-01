/**
 * The fields that an organisation fixes for its agents (BLD-3): their names, their kinds, whether they must be there and who changes them. A value
 * belongs to a field by its name, so what people noted before stays, and is named when it does not fit. No audit row holds a name or a choice.
 */
import type { OrgTx } from '@nexgile/db'
import { secretsInWords } from '@nexgile/agent-spec/secrets'
import { registryKeyOf, STUDIO_VALUES_LIMITS as V, type StudioFieldChange, type StudioFieldInput, type StudioFieldKept, type StudioRegistryConflict } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { record, registryOf, type RegistryEnv, type Writer } from './notes.ts'
import { lockRegistry } from './store.ts'
import * as db from './values-store.ts'

export const fieldJson = ({ nameKey: _, ...field }: db.FieldRow): StudioFieldKept => field

const conflict = (details: StudioRegistryConflict, message: string): ApiError => new ApiError('conflict', message, { details })
const noField = () => new ApiError('not_found', 'There is no such field.')

/** Everybody of the organisation reads these words, and a key in them would be everybody's. */
function refuseSecrets({ name, choices }: { name: string; choices: readonly string[] }): void {
  for (const [field, words] of [['name', name], ['choices', choices.join('\n')]] as const) {
    if (secretsInWords(words).length > 0) throw new ApiError('validation_failed', 'A password or a key stands in this field. Everybody of the organisation could read it.', { details: { field, reason: 'secret' } })
  }
}

const nameTaken = (name: string) => conflict({ reason: 'name_taken', name }, `There is a field "${name}" already.`)
type Input = Omit<z.output<typeof StudioFieldInput>, never>

export async function makeField(env: RegistryEnv, tx: OrgTx, by: Writer, input: Input): Promise<StudioFieldKept> {
  refuseSecrets(input)
  await lockRegistry(tx)
  const fields = await db.listFields(tx)
  const nameKey = registryKeyOf(input.name)
  const same = fields.find((field) => field.nameKey === nameKey)
  if (same) throw nameTaken(same.name)
  if (fields.length >= V.fields) throw new ApiError('limit_reached', `An organisation can fix at most ${V.fields} notes for its agents.`, { details: { limit: 'studio_registry_fields', max: V.fields } })
  const field: db.FieldRow = { id: Bun.randomUUIDv7(), ...input, nameKey, revision: 1 }
  await db.insertField(tx, field, by.userId, new Date(env.now()))
  // "sap module" of one agent is the field "SAP module" from now on
  await db.renameNotes(tx, nameKey, field)
  await record(env, tx, by, 'studio.registry.field_changed', registryOf(tx), { fieldId: field.id, change: 'made', kind: field.kind, isRequired: field.isRequired, changedBy: field.changedBy })
  return fieldJson(field)
}

const isSame = (a: Input, b: Input): boolean =>
  a.name === b.name && a.kind === b.kind && a.several === b.several && a.isRequired === b.isRequired && a.changedBy === b.changedBy && a.choices.length === b.choices.length && a.choices.every((choice, nth) => choice === b.choices[nth])

export async function changeField(env: RegistryEnv, tx: OrgTx, by: Writer, id: string, { revision, ...input }: z.output<typeof StudioFieldChange>): Promise<StudioFieldKept> {
  refuseSecrets(input)
  await lockRegistry(tx)
  const fields = await db.listFields(tx)
  const now = fields.find((field) => field.id === id)
  if (!now) throw noField()
  if (isSame(now, input)) return fieldJson(now)
  if (now.revision !== revision) throw conflict({ reason: 'field_changed', name: now.name }, `Somebody changed the field "${now.name}" meanwhile. Nothing of yours was saved. Look at what is there now, then do it again.`)
  const nameKey = registryKeyOf(input.name)
  const same = fields.find((field) => field.id !== id && field.nameKey === nameKey)
  if (same) throw nameTaken(same.name)
  // an agent would have two values of one name then, and one of them would have to go
  if (nameKey !== now.nameKey && (await db.hasNotes(tx, nameKey))) {
    throw conflict({ reason: 'name_taken', name: input.name }, `Agents have notes with the name "${input.name}" already. Choose another name, or fix a field of its own for them.`)
  }
  const field: db.FieldRow = { id, ...input, nameKey, revision: now.revision + 1 }
  await db.updateField(tx, field, by.userId, new Date(env.now()))
  if (field.name !== now.name) await db.renameNotes(tx, now.nameKey, field)
  await record(env, tx, by, 'studio.registry.field_changed', registryOf(tx), { fieldId: id, change: 'changed', kind: field.kind, isRequired: field.isRequired, changedBy: field.changedBy })
  return fieldJson(field)
}

/** What agents have there stays with them, as notes of their own. */
export async function deleteField(env: RegistryEnv, tx: OrgTx, by: Writer, id: string): Promise<void> {
  await lockRegistry(tx)
  const now = (await db.listFields(tx)).find((field) => field.id === id)
  if (!now) throw noField()
  await db.deleteField(tx, id)
  await record(env, tx, by, 'studio.registry.field_changed', registryOf(tx), { fieldId: id, change: 'deleted', kind: now.kind, isRequired: now.isRequired, changedBy: now.changedBy })
}
