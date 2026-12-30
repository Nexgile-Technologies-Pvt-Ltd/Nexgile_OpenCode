/** A repository over smart HTTP: what its branches are, and a push of one branch. (https://git-scm.com/docs/http-protocol) */
import { type Advertised, type GitObject, NoLines, packOf, pushBody, type Pushed, readAdvertised, readPushed } from '../../git/index.ts'
import { CallFailure } from '../failure.ts'
import type { OpenSystem } from '../http/way.ts'
import { bytesOf } from '../json.ts'
import type { GitWay } from './settings.ts'

/** A repository with 200,000 branches and tags fits. */
const MOST_REFS_BYTES = 30_000_000
const MOST_ANSWER_BYTES = 1_000_000
const HEADERS = { 'user-agent': 'git/nexgile-agents' }

/** What a server says that has no such repository, or shows it to nobody without the right. */
const noRepository = (name: string, system: string): CallFailure => new CallFailure('refused', 'not_found', `${system} has no repository "${name}", or the account of the connection may not see it.`)

export class Repository {
  private readonly system: OpenSystem<GitWay>
  private readonly address: string

  constructor(
    system: OpenSystem<GitWay>,
    private readonly name: string,
    path: string,
  ) {
    const { ofRepositories } = system.settings
    this.system = system.as({ ...system.settings, ...ofRepositories })
    this.address = `${ofRepositories.url}${path}`
  }

  /** For a fetch: every branch, and with which one the repository begins. */
  branches = (): Promise<Advertised> => this.advertised('git-upload-pack')
  /** For a push. A server refuses it already here when the account may only read. */
  branchesToPush = (): Promise<Advertised> => this.advertised('git-receive-pack')

  private async advertised(service: 'git-upload-pack' | 'git-receive-pack'): Promise<Advertised> {
    try {
      return await this.system.ask({ method: 'GET', url: `${this.address}/info/refs?service=${service}`, headers: new Headers(HEADERS), body: null }, async (response) => {
        const bytes = await bytesOf(response.body, { maxBytes: MOST_REFS_BYTES, system: this.system.name })
        try {
          return readAdvertised(bytes, service)
        } catch (error) {
          if (!(error instanceof NoLines)) throw error
          throw new CallFailure('unusable', 'bad_answer', `${this.system.name} does not answer as a Git server does: ${error.message}. Look at the address in the settings of the connection.`)
        }
      }, { isRead: true })
    } catch (error) {
      if (error instanceof CallFailure && error.code === 'not_found') throw noRepository(this.name, this.system.name)
      if (error instanceof CallFailure && error.code === 'not_allowed' && service === 'git-receive-pack') throw new CallFailure('refused', 'not_allowed', `The account of the connection may not push to "${this.name}". Give it the right to write there.`)
      throw error
    }
  }

  /** Once. Whether an answer that was lost has pushed it, the branch says. */
  push(asked: { from: string; to: string; branch: string; can: readonly string[]; objects: readonly GitObject[] }): Promise<Pushed> {
    const ref = `refs/heads/${asked.branch}`
    const body = pushBody({ from: asked.from, to: asked.to, ref, can: asked.can }, packOf(asked.objects))
    const headers = new Headers({ ...HEADERS, 'content-type': 'application/x-git-receive-pack-request', accept: 'application/x-git-receive-pack-result' })
    return this.system.send({ method: 'POST', url: `${this.address}/git-receive-pack`, headers, body }, async (response) => {
      const said = readPushed(await bytesOf(response.body, { maxBytes: MOST_ANSWER_BYTES, system: this.system.name }), ref)
      if (said === null) throw new CallFailure('unusable', 'bad_answer', `${this.system.name} took the push, and does not say what became of it.`)
      return said
    }, { isRead: false })
  }
}
