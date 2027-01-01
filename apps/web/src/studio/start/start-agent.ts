/**
 * From a procedure, or a sentence about it, to a project whose assistant works on the first draft of an agent
 * (docs/cloud/home.md, "Studio begins with the procedure"): the project, the files, and the first message.
 *
 * What was done stays done when a later step fails: pressing again goes on from there.
 */
import { startOf as textStart } from '@nexgile/agent-spec/cut'
import type { StudioChatDocument } from '@nexgile/platform-client'
import { titleOf } from '../../home/title-of'
import { documentTypeOf } from '../assistant/attached'
import type { StudioClient } from '../home-store'
import { makeOnce } from '../once'
import { nameOf, textOf } from '../project/name'
import { startOf } from '../../short-text'

export interface StartAgent {
  text: string
  files: readonly File[]
  /** The message while the person gave files and wrote nothing. */
  words: string
  /** The unit to which the project belongs (ORG-3). Left out: the service decides it. */
  unitId?: string | null | undefined
}

/** The project is called what the person wants done, or what the procedure is called. */
export function projectTitle({ text, files }: Pick<StartAgent, 'text' | 'files'>): string {
  const typed = nameOf(titleOf(text))
  return typed || textStart(nameOf((files[0]?.name ?? '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')), 60)
}

export class AgentStarter {
  private readonly once = makeOnce()
  private projectId: string | null = null
  private readonly read = new Map<File, StudioChatDocument>()

  constructor(private readonly client: StudioClient, private readonly orgId: string) {}

  /** The project once it is there, also when a later step failed. */
  get project(): string | null {
    return this.projectId
  }

  /** The files that the service has read, for a chat that could not begin. */
  get documents(): StudioChatDocument[] {
    return [...this.read.values()]
  }

  /** Answers the project and its chat. */
  async start(wanted: StartAgent): Promise<{ projectId: string; chatId: string }> {
    const text = textOf(wanted.text) || wanted.words
    if (this.projectId === null) {
      const body = { title: projectTitle(wanted), files: [], message: '', ...(wanted.unitId !== undefined && { unitId: wanted.unitId }) }
      const { id } = await this.once(body, idempotencyKey => this.client.call('studio.projects.create', { params: { orgId: this.orgId }, body }, { idempotencyKey }))
      this.projectId = id
    }
    const params = { orgId: this.orgId, projectId: this.projectId }
    for (const file of wanted.files) {
      if (this.read.has(file)) continue
      this.read.set(file, await this.client.call('studio.assistant.addDocument', { params, query: { name: startOf(file.name.trim(), 200).toWellFormed() } }, {
        rawBody: { contentType: documentTypeOf(file)!, bytes: new Uint8Array(await file.arrayBuffer()) },
      }))
    }
    const documents = wanted.files.flatMap(file => this.read.get(file)?.id ?? [])
    const body = { text, ...(documents.length > 0 ? { documents } : {}) }
    const { chat } = await this.once({ ...body, projectId: this.projectId }, idempotencyKey => this.client.call('studio.assistant.start', { params, body }, { idempotencyKey }))
    return { projectId: this.projectId, chatId: chat.id }
  }
}
