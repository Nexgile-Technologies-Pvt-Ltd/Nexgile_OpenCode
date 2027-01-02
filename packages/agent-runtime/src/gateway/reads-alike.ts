/** What a person reads about an action that was done for a number that reads like the one they are asked about (`../ledger/reads-alike.ts`). */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { signsIn } from '../content-checks/signs.ts'
import type { ApprovalRequest, Json } from '../contracts/index.ts'
import type { LedgerAttempt } from '../ledger/index.ts'
import { spelled } from '../ledger/key.ts'

type Money = NonNullable<ApprovalRequest['amount']>

/** Every amount of money in a value, with its currency. */
export function amountsIn(schema: DataSchema, value: Json | undefined, beside: Json = null): Money[] {
  if (value === undefined || value === null) return []
  if (schema.type === 'string') {
    const currency = schema.currency ?? (schema.currency_field !== undefined && typeof beside === 'object' && beside !== null && !Array.isArray(beside) ? beside[schema.currency_field] : undefined)
    return typeof currency === 'string' && typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value) ? [{ value, currency }] : []
  }
  if (schema.type === 'array') return Array.isArray(value) ? value.flatMap((one) => amountsIn(schema.items, one)) : []
  if (schema.type !== 'object' || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(schema.properties).flatMap(([name, field]) => (Object.hasOwn(value, name) ? amountsIn(field, value[name], value) : []))
}

/** The fields of its key that are written in another way there. A sign belongs to the case in which it stands, and says something else in another one. */
function writtenThere(key: readonly string[], there: readonly string[]): string | null {
  const other = there.filter((part, at) => key[at] === undefined || spelled(part) !== spelled(key[at]))
  // the number can stand there twice: for the case and for the invoice
  return other.length === 0 || other.some((part) => signsIn(part).length > 0) ? null : [...new Set(other)].join(', ')
}

/** `key`: of whoever asks. */
export function asReadAlike(input: DataSchema, key: readonly string[], before: LedgerAttempt): NonNullable<ApprovalRequest['readsAlike']> {
  const amounts = amountsIn(input, before.input)
  return {
    attemptId: before.attemptId, runId: before.scope.runId, at: before.claimedAt, key: writtenThere(key, before.key), isDone: before.state === 'done' || before.contradiction?.kind === 'happened_after_all',
    // of several amounts, nobody could say which one this is
    amount: amounts.length === 1 ? amounts[0]! : null,
  }
}
