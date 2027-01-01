/** Which organisations of the person let chats move (CLI-5, CLI-6), and where in them a chat can go. */
import { PlatformApiError } from '@nexgile/platform-client/errors'
import type { MoveOrganisation, MoveTargets } from '@nexgile/shared/chat-moves/to-cloud'
import { CloudNotSignedInError } from '../cloud/cloud-account'
import { CloudLine, type MovesAccount } from './cloud-line'

const KEPT_MS = 10 * 60_000

export interface OfferOptions {
  account: MovesAccount
  clientName: string
  now(): number
  fetch?: typeof fetch
}

export class MoveOffer {
  private readonly line: CloudLine
  private kept: { address: string | null; at: number; by: string[] } | null = null
  private asking: Promise<void> | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly o: OfferOptions) {
    this.line = new CloudLine({ account: o.account, clientName: o.clientName, cutOff: () => {}, fetch: o.fetch })
  }

  /** The numbers of the organisations that have it. */
  get by(): readonly string[] {
    return this.kept && this.kept.address === this.o.account.address() ? this.kept.by : []
  }

  onChanged(listener: () => void): void {
    this.listeners.add(listener)
  }

  /** Signed in, signed out, or to another address. */
  accountChanged(): void {
    this.kept = null
    void this.ask()
  }

  /** Whether the menu names it at all. Asked now and then, never waited for. */
  ask(): Promise<void> {
    const address = this.o.account.address()
    if (this.kept && this.kept.address === address && this.o.now() - this.kept.at < KEPT_MS) return Promise.resolve()
    this.asking ??= (async () => {
      const before = this.by
      const targets = address ? await this.targets([]) : { state: 'needs_sign_in' as const }
      // Without a line it stays as it was, and is asked again soon
      if (targets.state === 'unreachable') this.kept = { address, at: this.o.now() - KEPT_MS + 60_000, by: [...before] }
      else this.kept = { address, at: this.o.now(), by: targets.state === 'ok' ? targets.organisations.map(one => one.id) : [] }
      if (this.by.join() !== before.join()) for (const listener of this.listeners) listener()
    })().catch(() => {}).finally(() => { this.asking = null })
    return this.asking
  }

  /** Where a chat of a repository with these addresses can go. */
  async targets(remotes: string[]): Promise<MoveTargets> {
    const address = this.o.account.address()
    if (!address) return { state: 'needs_sign_in' }
    try {
      const organisations = await this.o.account.organisations(address)
      if (!organisations) return { state: 'needs_sign_in' }
      const client = await this.line.client(address)
      const found = await Promise.all(organisations.map(async ({ id, slug, name }): Promise<MoveOrganisation | null> => {
        try {
          const { workspaces, repository, mayCreate } = await client.call('chatMoves.targets', { params: { orgId: id }, body: { remotes } }, { retry: false })
          const page = `${address.replace(/\/+$/, '')}/o/${encodeURIComponent(slug)}/agents/new${repository ? `?repository=${encodeURIComponent(repository.fullName)}` : ''}`
          return { id, slug, name, workspaces, repository: repository?.fullName ?? null, newWorkspaceUrl: mayCreate ? page : null }
        } catch (error) {
          // Switched off there, an older cloud, or an organisation that lets nobody in like this
          if (error instanceof PlatformApiError && (error.status === 403 || error.status === 404)) return null
          throw error
        }
      }))
      const offering = found.filter(one => one !== null)
      return offering.length ? { state: 'ok', organisations: offering } : { state: 'off' }
    } catch (error) {
      if (error instanceof CloudNotSignedInError || (error instanceof PlatformApiError && error.status === 401)) return { state: 'needs_sign_in' }
      return { state: 'unreachable' }
    }
  }
}
