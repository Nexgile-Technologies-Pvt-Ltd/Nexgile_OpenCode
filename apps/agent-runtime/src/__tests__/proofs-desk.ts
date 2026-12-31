/** A database, indexes and a model for "Check everything" of each (RDY-4) in the browser tests, which nobody else uses. The services that look at texts are those of the whole bench. */
import { CONTEXT_TO_PROVE, modelThatDoesAllWell, startVendors } from '@nexgile/agent-runtime/testing'
import { startQdrant } from '../../../../infra/dev/fake-indexes/index.ts'
import { type EmptyDatabase, openEmptyDatabase } from './empty-database.ts'

/** The first one is there for tests, the other one for real work. */
export const CHECKED_KINDS_AREAS = ['touchstone', 'pyxis'] as const
const KEY = 'made-up-key-of-the-store'

export class ProofsDesk {
  /** With which one it lets somebody in now. */
  private key = KEY
  readonly models = `{ main: { connection: assayer, model: good-model, sees: true, contextTokens: ${CONTEXT_TO_PROVE}, maxOutputTokens: 1000, prices: { input: '3.00', output: '15.00' } }, embedding: { connection: assayer-meanings, model: text-embedding-3-small, dimensions: 256 } }`
  private constructor(private readonly database: EmptyDatabase, private readonly store: Awaited<ReturnType<typeof startQdrant>>, private readonly vendors: Awaited<ReturnType<typeof startVendors>>) {}

  static async open(): Promise<ProofsDesk> {
    const desk = new ProofsDesk(...(await Promise.all([openEmptyDatabase(), startQdrant({ key: KEY }), startVendors()])))
    desk.model(null)
    return desk
  }
  get env(): Record<string, string> {
    return { PROOF_STORE_KEY: KEY, PROOF_PASSWORD: this.database.password, PROOF_MODEL_KEY: 'made-up-key-of-a-model' }
  }
  /** For `models.connections` of the settings. */
  get connection(): string {
    return `    assayer: { kind: anthropic, address: '${this.vendors.address}', key: { env: PROOF_MODEL_KEY } }\n    assayer-meanings: { kind: openai-compatible, address: '${this.vendors.address}/v1', key: { env: PROOF_MODEL_KEY } }\n`
  }
  connections(area: string): string {
    if (!(CHECKED_KINDS_AREAS as readonly string[]).includes(area)) return ''
    const line = (name: string, about: object): string => `      ${name}: ${JSON.stringify(about)}\n`
    const index = (more: object): object => ({ kind: 'index', settings: { store: 'qdrant', url: this.store.url, tls: 'off', sign_in: 'key', ...more }, secret: { env: 'PROOF_STORE_KEY' } })
    return [
      line('shop', { kind: 'sql', settings: this.database.settings, secret: { env: 'PROOF_PASSWORD' } }),
      line('handbooks', { ...index({ base: 'handbook', use: 'write' }), ...(area === CHECKED_KINDS_AREAS[0] && { test: true }) }),
      line('notes', index({ base: 'notes', use: 'write' })),
      line('library', index({ base: 'library', use: 'read', index: 'none-there', fields: { text: 'content' }, open_to_all: { reason: 'Everybody reads the library.' } })),
    ].join('')
  }

  /** How the model answers from now on: null is a good one. */
  model(way: 'unknown_key' | 'nonsense' | null): void {
    this.vendors.otherwise = way === null ? modelThatDoesAllWell : () => (way === 'nonsense' ? { kind: 'text', text: ['Bananas'] } : { kind: 'error', status: 401, code: 'authentication_error', message: 'invalid x-api-key' })
  }
  /** The store of the indexes is away for so many of its next answers. Null: it is there. */
  storeIsAway(times: number | null): void {
    this.store.settle()
    if (times !== null) this.store.order({ fault: 'unavailable', times })
  }
  /** Takes another key from now on, or its own again. */
  storeSignIn(isOver: boolean): void {
    this.key = isOver ? 'another-key' : KEY
    this.store.signIn(this.key)
  }
  /** What an administrator of the database runs. */
  async run(statements: readonly string[]): Promise<void> {
    for (const one of statements) await this.database.run(one)
  }
  /** The names of what is in the store. */
  async there(): Promise<string[]> {
    const said = (await (await fetch(`${this.store.url}/collections`, { headers: { 'api-key': this.key } })).json()) as { result: { collections: Array<{ name: string }> } }
    return said.result.collections.map(({ name }) => name)
  }
  async stop(): Promise<void> {
    await Promise.all([this.database.close(), this.store.close(), this.vendors.close()])
  }
}
