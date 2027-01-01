/** A service in memory that keeps the versions of one project and joins what two people save, as the real one does (STU-2). */
import { joinPackages } from '@nexgile/agent-spec/merge'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { createPlatformClient, type StudioSave } from '@nexgile/platform-client'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../../shell/__tests__/fake-fetch'
import { CodeStore } from '../../code/code-store'
import type { DraftKeeper, KeptDraft } from '../../code/kept-drafts'
import { EditStore, type EditStoreDeps } from '../edit-store'

const encoder = new TextEncoder()
export const bytes = (files: ReadonlyMap<string, string> | Record<string, string>): PackageFiles => new Map([...(files instanceof Map ? files : Object.entries(files))].map(([path, text]) => [path, encoder.encode(text)]))
export const textsOf = (files: PackageFiles): Map<string, string> => new Map([...files].map(([path, content]) => [path, new TextDecoder('utf-8', { ignoreBOM: true }).decode(content)]))

/** What this browser keeps, in memory. */
export class Keeper implements DraftKeeper {
  readonly drafts = new Map<string, KeptDraft>()
  readonly held = new Set<string>()
  async list() { return [...this.drafts.values()].filter(({ id }) => !this.held.has(id)) }
  async keep(draft: Omit<KeptDraft, 'userId' | 'orgId' | 'projectId'>) { this.drafts.set(draft.id, { userId: IDS.user, orgId: IDS.acme, projectId: IDS.created, ...draft }) }
  async forget(id: string) { this.drafts.delete(id) }
  hold(id: string) { this.held.add(id); return () => { this.held.delete(id) } }
  close() {}
}

const version = (number: number, message: string) => ({ version: number, madeBy: 'person', author: null, at: '2026-12-25T09:00:00.000Z', message, basedOn: number - 1 || null, joined: false, restoredFrom: null, files: 1, sizeBytes: 1, changedFiles: 1, previous: number - 1 || null, standsFor: 1, withOthers: false })

export class Service {
  readonly versions: Map<string, string>[]
  readonly messages: string[] = ['']
  readonly requests: string[] = []
  /** What it answers instead, one after the other. "lost": it does what was asked, and the answer does not arrive. */
  answers: (Answer | 'gone' | 'lost')[] = []
  private readonly done = new Map<string, Answer>()

  constructor(files: PackageFiles) {
    this.versions = [textsOf(files)]
  }

  get newest(): { version: number; files: PackageFiles } {
    return { version: this.versions.length, files: bytes(this.versions.at(-1)!) }
  }

  /** Somebody else saves. */
  add(files: PackageFiles): void {
    this.versions.push(textsOf(files))
    this.messages.push('')
  }

  private save({ base, message = '', files, deleted }: StudioSave): Answer {
    const before = this.versions[base - 1]!
    const mine = new Map(before)
    for (const { path, content } of files ?? []) mine.set(path, content)
    for (const path of deleted ?? []) mine.delete(path)
    const joined = joinPackages(before, this.versions.at(-1)!, mine)
    if (joined.kind === 'conflict') return errorAnswer(409, 'conflict', { reason: 'same_place_changed', base, currentVersion: this.versions.length, conflicts: [], total: joined.conflicts.length })
    const wasNewest = base === this.versions.length
    this.versions.push(new Map(joined.files))
    this.messages.push(message)
    return { status: 201, body: { saved: true, version: version(this.versions.length, message), joined: wasNewest ? null : { from: base, to: this.versions.length - 1, files: [] } } }
  }

  /** It does not wait and try again by itself, so that a test sees each try of the store. */
  readonly client = createPlatformClient({
    baseUrl: '', auth: { type: 'cookie' }, clientName: 'web', retryDelaysMs: [],
    fetch: fakeFetch(({ method, path, body, headers }) => {
      this.requests.push(`${method} ${path.replace(/^.*\/versions/, '')}`)
      if (method === 'GET') {
        const number = Number(/versions\/(\d+)\/package$/.exec(path)![1])
        return { status: 200, body: { version: number, files: [...this.versions[number - 1]!].map(([file, content]) => ({ path: file, content, sizeBytes: 1, sha256: '0'.repeat(64), since: 1 })) } }
      }
      const instead = this.answers.shift()
      if (instead === 'gone') throw new TypeError('Failed to fetch')
      if (instead && instead !== 'lost') return instead
      const key = headers['idempotency-key']!
      const answer = this.done.get(key) ?? this.save(body as StudioSave)
      this.done.set(key, answer)
      if (instead === 'lost') throw new TypeError('Failed to fetch')
      return answer
    }).fetch as unknown as typeof fetch,
  })

  /** One person at the page. */
  person(more: Partial<EditStoreDeps> & { keeper?: Keeper } = {}) {
    const { keeper = new Keeper(), ...deps } = more
    const waits: number[] = []
    const code = new CodeStore({ client: this.client, orgId: IDS.acme, projectId: IDS.created, keeper, now: () => 7, savesByItself: true }, this.newest)
    let told = 0
    const store = new EditStore({ code, onSaved: () => { told++ }, wait: async (ms) => { waits.push(ms) }, ...deps })
    void store.open()
    return { store, code, keeper, waits, told: () => told, now: () => store.getSnapshot() }
  }
}

/** Until nothing is on its way any more. */
export async function until(isSo: () => boolean): Promise<void> {
  for (let turn = 0; !isSo(); turn++) {
    if (turn > 2_000) throw new Error('It never came to an end.')
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}
