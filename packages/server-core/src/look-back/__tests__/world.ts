/** A workspace on disk with its chats, for the tests of the look back. */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Message } from '@nexgile/core/types'
import { createProject, loadProject } from '@nexgile/shared/projects'
import type { ChatToLookAt } from '../../sessions/session-manager/look-back'
import { Chat, voucherChat } from '../../../../shared/src/look-back/__tests__/chat'
import { LookBack, type LookBackAct, type LookBackHost, type LookBackPerson, type WordsModel } from '../look-back'

export { Chat, voucherChat }
export const MIA: LookBackPerson = { id: 'mia', isOwner: false }
export const EDDIE: LookBackPerson = { id: 'eddie', isOwner: false }
export const OLIVIA: LookBackPerson = { id: 'olivia', isOwner: true }

type Question = Parameters<WordsModel['ask']>[0]

export class World {
  readonly base = mkdtempSync(join(tmpdir(), 'look-back-ws-'))
  /** Where a workspace keeps what is its own. */
  readonly root = join(this.base, '.nexgile')
  readonly folder = mkdtempSync(join(tmpdir(), 'look-back-code-'))
  readonly project: { id: string; slug: string }
  readonly chats = new Map<string, ChatToLookAt>()
  readonly acts: LookBackAct[] = []
  readonly asked: Question[] = []
  readonly services = new Map<string, boolean>()
  changes = 0
  now = Date.UTC(2026, 11, 28, 12)
  merged = new Set<string>()
  hasModel = true
  prices: WordsModel['prices'] = { input: 0.27, output: 1.1 }
  cost: (question: Question) => number = () => 0.004
  answer: (question: Question) => string | Promise<string> = () => JSON.stringify({
    good: 'Wrote the failing test first.', detour: 'Ran `npm test` four times before the database was there.',
    proposals: [{ kind: 'instructions', text: 'Tests need the database: run `npm run db` first.', step: 10 }],
  })
  look: LookBack

  constructor() {
    const { id, slug } = createProject(this.root, { name: 'Shop' })
    this.project = { id, slug }
    this.look = this.start()
  }

  get workspace() {
    return { id: 'ws', rootPath: this.root }
  }

  host(): LookBackHost {
    return {
      chat: async id => this.chats.get(id) ?? null,
      chats: () => [...this.chats.values()].sort((a, b) => b.lastMessageAt - a.lastMessageAt),
      thread: ({ id }) => ({ checksUsd: 0, isMerged: this.merged.has(id) }),
      place: ({ projectId, folder }) => ({
        workspaceRoot: this.root, folder, hasEnvironments: true,
        ...(projectId ? { project: this.project.slug } : {}),
        services: this.servicesHere,
      }),
      services: () => this.servicesHere,
      model: () => (this.hasModel ? { prices: this.prices, ask: async question => { this.asked.push(question); return { text: await this.answer(question), costUsd: this.cost(question) } } } : null),
      changed: () => { this.changes++ },
      acted: act => { this.acts.push(act) },
      now: () => this.now,
    }
  }
  private readonly servicesHere = { isOn: (kind: string) => this.services.get(kind) ?? false, set: (kind: string, isOn: boolean) => { this.services.set(kind, isOn) } }

  /** The program starts again: only what is on disk is left. */
  start(): LookBack {
    this.look = new LookBack(this.host())
    return this.look
  }

  add(id: string, chat: Chat = voucherChat(), more: Partial<ChatToLookAt> = {}): ChatToLookAt {
    const path = join(this.root, 'sessions', id)
    mkdirSync(path, { recursive: true })
    const made: ChatToLookAt = {
      id, workspace: this.workspace, name: `Chat ${id}`, path, folder: this.folder, messages: chat.messages as Message[], isWorking: false, isHidden: false, lastMessageAt: chat.now,
      usd: chat.around.usd, openUsd: 0, subtasksUsd: 0, asideUsd: 0, tokens: { input: 100, output: 100 }, ...more,
    }
    this.chats.set(id, made)
    return made
  }

  async made(id: string, person = MIA, options: Parameters<LookBack['make']>[3] = {}) {
    await this.look.make('ws', id, person, options)
    await this.look.idle()
    return (await this.look.view('ws', id, person))!
  }

  details = () => loadProject(this.root, this.project.slug)!.config.details ?? ''

  end(): void {
    rmSync(this.base, { recursive: true, force: true })
    rmSync(this.folder, { recursive: true, force: true })
  }
}
