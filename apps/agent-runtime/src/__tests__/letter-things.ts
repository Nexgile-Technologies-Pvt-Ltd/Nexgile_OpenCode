/** Mails of agents that came back as undeliverable (#2215, docs/agents/came-back.md), for the tests of the routes and of the Console. */
import { PostgresLedger } from '@nexgile/agent-runtime/ledger'
import { LettersOut, LettersRound } from '@nexgile/agent-runtime/letters-out'
import type { Program } from '../program.ts'
import { recordedRun, scopeOf } from './recorded-run.ts'

export const CAME_BACK = '/api/v1/areas/finance/came-back'
/** A mail of a run of its own has come back. */
export const newLetterBack = async (program: Program): Promise<string> => `${CAME_BACK}/${await mailCameBack(program, 'finance', await recordedRun(program))}`

const MINUTE = 60_000
/** This run has sent a mail, and its system says that it did not arrive. Gives its number. `isLate`: the system still tries. `hasLeftOnly`: nobody has looked yet. */
export async function mailCameBack(program: Program, area: string, run: string, { to = 'anna@example.test', isLate = false, why = 'no_address' as const, hasLeftOnly = false, action = 'write-to-customer', said = '550 5.1.1 The email account that you tried to reach does not exist.' }: { to?: string; isLate?: boolean; why?: 'no_address' | 'full' | 'refused' | 'not_reached'; hasLeftOnly?: boolean; action?: string; said?: string } = {}): Promise<string> {
  const { store, settings, clock, record } = program.runtime
  const keys = settings.encryptionKeys
  const sentAt = new Date(clock.now().getTime() - 5 * MINUTE)
  const then = { now: () => sentAt }
  const ledger = new PostgresLedger({ store, now: () => sentAt, keys })
  const scope = await scopeOf(program, run, area)
  const input = { to, text: 'Your parcel is on its way.' }
  const also = new LettersOut({ store, clock: then, keys, isOn: () => true, countsTests: true }).ofAction({ scope, connection: 'mail', place: 'support@acme.test', input })!
  const key = `mail/${crypto.randomUUID()}`
  const taken = await ledger.claim({ scope, requestKey: key, actionId: action, key: [key], input, keyIsSent: false, limits: [] }, { also })
  if (taken.kind !== 'claimed') throw new Error(taken.kind)
  const { attemptId } = taken.attempt
  await ledger.send(area, attemptId)
  await ledger.settle(area, attemptId, { state: 'done', output: { mail: 'm-1' } })
  if (hasLeftOnly) return attemptId
  const back = { attemptId, at: clock.now().toISOString(), isLate, why, who: [to], said, shown: { who: [to], said } }
  await new LettersRound({
    store, clock, keys, ledger, record, onError: (error) => { throw error },
    look: async (attempts) => ({ kind: 'done', asked: attempts.map((one) => one.attemptId), back: attempts.some((one) => one.attemptId === attemptId) ? [back] : [] }),
  }).work(area, new AbortController().signal)
  return attemptId
}
