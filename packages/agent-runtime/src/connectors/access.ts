/** What a connector needs to sign in, and how it keeps that to itself. */
import { inTurns, Turns } from '../clock/index.ts'
import { type FoundDocument, isHeaderValue, type Json, type ToolOutcome } from '../contracts/index.ts'
import { secretCleaner, valueCleaned } from '../secrets/without.ts'
import { CallFailure, whyNoSettings } from './failure.ts'

/** What the Runtime knows about a connection. Why it cannot be read stays out of the message: that can name where a secret is. */
export async function readable<T>(connection: string, asked: Promise<T>): Promise<T> {
  try {
    return await asked
  } catch (error) {
    if (error instanceof CallFailure) throw error
    const { code, mayPass } = whyNoSettings(error)
    throw new CallFailure('not_sent', code, `The settings or the secret of the connection "${connection}" cannot be read at the moment.`, mayPass)
  }
}

/** The secret, when there is one and it can be sent. */
export function usableSecret(secret: string | null, system: string): string {
  if (secret === null) throw new CallFailure('not_sent', 'no_secret', `The connection to ${system} needs a secret, and none is stored.`)
  if (!isHeaderValue(secret)) throw new CallFailure('not_sent', 'bad_secret', `The secret of the connection to ${system} has a sign in it that cannot be sent.`)
  return secret
}

/** A system that repeats a secret in its answer gives it to nobody. */
export async function cleaned(outcome: ToolOutcome, secrets: readonly string[]): Promise<ToolOutcome> {
  if (secrets.length === 0) return outcome
  const words = secretCleaner(secrets)
  const turns = new Turns()
  const { exchange } = outcome
  const said = exchange && { exchange: (await inTurns(valueCleaned(exchange as unknown as Json, words), turns)) as unknown as typeof exchange }
  if (outcome.kind !== 'done') return { ...outcome, ...said, message: words(outcome.message) }
  const output = await inTurns(valueCleaned(outcome.output, words), turns)
  return { ...outcome, ...said, output, ...(outcome.documents && { documents: (await inTurns(valueCleaned(outcome.documents as unknown as Json, words), turns)) as unknown as FoundDocument[] }) }
}

/** The two ways to sign in never mix: a person's own account, or one that belongs to the connection. */
export function checkWay(isForPeople: boolean, forPerson: string | null, system: string): void {
  if (isForPeople && forPerson === null) throw new CallFailure('not_sent', 'bad_connection', `Each person uses ${system} with an account of their own, and this call is for nobody. The package has to say "access: person" for this connection.`)
  if (!isForPeople && forPerson !== null) throw new CallFailure('not_sent', 'bad_connection', `The connection to ${system} signs in with one account for all, and not with the access of a person. Its settings have to say { person: ... } in "sign_in".`)
}
