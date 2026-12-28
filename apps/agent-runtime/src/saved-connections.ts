/**
 * How an administrator sets up a connection on a page (CNX-13, #2021): its settings with their rules, and its secret in the same step. The secret
 * is held to the settings before anything is saved, so nobody finds out from an agent's failure that a key does not fit. docs/agents/sign-ins.md is
 * the page.
 */
import type { SettingAnswer, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import { certificateIn, lookAtSecret, partsOf, secretText, showsCertificate, type ShownCertificate } from '@nexgile/agent-runtime/connectors'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type AreaSecrets, type KeptSecrets, SecretUnreadable, usableAsSecret } from '@nexgile/agent-runtime/secrets'
import type { AreaTx, Store } from '@nexgile/agent-runtime/store'
import type { SecretPart } from '@nexgile/agent-connectors/secrets'
import type { ConnectionSettings, ConnectionsNow } from './connectors-part.ts'

export interface ConnectionToSave {
  name: string
  kind: string
  settings: JsonObject
  /** By the names of its parts. Null: what is kept stays, as long as it fits. */
  secret: Readonly<Record<string, string>> | null
  /** Tests and drafts may reach it. */
  test: boolean
  /** The number of its newest change that the person has seen. Null: there is no connection with this name. */
  replaces: number | null
  reason: string
  by: string
}
export interface ConnectionSaved {
  number: number | null
  /** Another administrator has to agree first. */
  proposal: string | null
  /** `missing`: the Runtime needs one and has none. */
  secret: 'kept' | 'missing' | 'none'
}
export type ConnectionAnswer = { kind: 'saved'; saved: ConnectionSaved } | { kind: 'wrong_secret'; field: string; message: string } | (SettingAnswer & { kind: 'refused' })

export interface ShownConnectionSettings {
  kind: string
  from: 'file' | 'page'
  /** The number of its newest change on a page. */
  change: number | null
  settings: JsonObject
  test: boolean
  /** Null: one word, and nobody knows more. */
  parts: SecretPart[] | null
  /** `elsewhere`: the settings file names its place. */
  secret: 'kept' | 'missing' | 'none' | 'elsewhere'
  /** With which one it signs in, where it shows one. */
  certificate: ShownCertificate | null
  /** Why nobody can say so. */
  certificateProblem: string | null
}

export interface SavedConnectionsOptions {
  now: ConnectionsNow
  store: Pick<Store, 'inArea'>
  desk: Pick<SettingsDesk, 'one' | 'change' | 'wouldBe'>
  secrets: Pick<AreaSecrets, 'read'>
  kept: Pick<KeptSecrets, 'list' | 'putWith'>
  clock: Pick<Clock, 'now'>
}

export class SavedConnections {
  constructor(private readonly options: SavedConnectionsOptions) {}

  /** What the settings say about one. Null: there is none. */
  async get(areaId: string, name: string): Promise<ShownConnectionSettings | null> {
    const { now, desk } = this.options
    // another copy of the Runtime may have saved it a moment ago
    await now.look()
    const connection = now.of(areaId).all.find((one) => one.name === name)
    if (!connection) return null
    const { kind, settings, test } = connection
    return {
      kind, settings, test: test !== undefined, parts: partsOf(connection),
      from: now.savedBy(areaId, name) === null ? 'file' : 'page',
      change: desk.one(areaId, `connections.${name}`).change?.row.number ?? null,
      secret: await this.stateOfSecret(areaId, name),
      ...(await this.certificateOf(areaId, connection)),
    }
  }

  /** The parts of the secret of a saved connection as one text. Null: there is no such connection. */
  async textOf(areaId: string, name: string, given: Readonly<Record<string, string>>): Promise<ReturnType<typeof secretText> | null> {
    await this.options.now.look()
    const connection = this.options.now.of(areaId).all.find((one) => one.name === name)
    return connection ? secretText(connection, given) : null
  }

  async save(areaId: string, { name, kind, settings, secret, test, reason, by, ...given }: ConnectionToSave): Promise<ConnectionAnswer> {
    const { now, store, desk, kept, clock } = this.options
    const setting = `connections.${name}`
    await now.look()
    const { value: before, change: last } = desk.one(areaId, setting)
    // somebody has taken away the one that had this name. A new one writes over nobody
    const replaces = given.replaces ?? (before === null ? last?.row.number ?? null : null)
    const needsSecret = partsOf({ kind: kind as ConnectionSettings['kind'], settings })?.length !== 0
    const value: Json = { kind, settings, ...(needsSecret && { secret: 'stored' }), ...(test && { test: true }) }
    const change = { name: setting, value, replaces, reason, by }

    let text: string | null = null
    if (secret !== null) {
      const tried = await desk.wouldBe(areaId, change)
      if (tried.kind === 'refused') return tried
      const wrong = (field: string, message: string) => ({ kind: 'wrong_secret' as const, field, message })
      const connection = { kind, name, settings }
      const given = secretText(connection, secret)
      if ('part' in given) return wrong(`secret.${given.part}`, given.message)
      const usable = usableAsSecret(given.text)
      if ('problem' in usable) return wrong('secret', usable.problem)
      const look = await lookAtSecret(connection, usable.value, clock.now())
      if (!look.ok) return wrong('secret', look.message)
      text = usable.value
    }

    // both hold from the same moment, or neither does: whoever sees the change knows that its secret is there
    let isKept = false
    const keep = async (tx: AreaTx): Promise<void> => {
      if (text === null) return
      await kept.putWith(tx, areaId, name, text, { kind: 'person', id: by })
      isKept = true
    }
    const answer = await desk.change(areaId, change, keep)
    // the same request once more changes nothing, and the secret in it can be another one
    if (answer.kind === 'changed' && text !== null && !isKept) await store.inArea(areaId, keep, 'connections.save')
    if (answer.kind === 'refused') return answer
    const number = answer.kind === 'changed' ? answer.number : null
    // what waits for a second person gets its secret when that one has agreed: it was given for what does not hold yet
    const proposal = answer.kind === 'waits' ? answer.proposal : null
    if (!needsSecret) return { kind: 'saved', saved: { number, proposal, secret: 'none' } }
    return { kind: 'saved', saved: { number, proposal, secret: (await this.stateOfSecret(areaId, name)) === 'kept' ? 'kept' : 'missing' } }
  }

  private async stateOfSecret(areaId: string, name: string): Promise<ShownConnectionSettings['secret']> {
    const secret = (await this.options.kept.list(areaId)).connections.find((one) => one.name === name)?.secret
    if (!secret) return 'none'
    return secret.source !== 'stored' ? 'elsewhere' : secret.kept ? 'kept' : 'missing'
  }

  private async certificateOf(areaId: string, connection: ConnectionSettings): Promise<Pick<ShownConnectionSettings, 'certificate' | 'certificateProblem'>> {
    if (connection.secret === null || !showsCertificate(connection)) return { certificate: null, certificateProblem: null }
    try {
      const { certificate, problem } = certificateIn(connection, await this.options.secrets.read(areaId, connection.name))
      return { certificate, certificateProblem: problem }
    } catch (error) {
      if (error instanceof SecretUnreadable) return { certificate: null, certificateProblem: error.message }
      throw error
    }
  }
}
