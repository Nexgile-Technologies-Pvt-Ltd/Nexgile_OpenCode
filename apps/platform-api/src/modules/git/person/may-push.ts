/**
 * DOR-9: whether somebody may push to a repository, asked with their own access, or whether the organisation's connection may.
 *
 * Azure DevOps and Bitbucket tell a connection little of what other people may do, but every Git server answers whoever wants to push before anything is
 * sent: Git's first request for a push (`GET …/info/refs?service=git-receive-pack`, https://git-scm.com/docs/http-protocol) is refused to those who may
 * only read. It changes nothing there. What the server holds back on one branch is another question (cowork/commands/rights.ts).
 */
import type { AppDeps } from '../../../http/deps.ts'
import { ownAccess } from './at-server.ts'
import { personAuthorization, refusalOf } from './host-git.ts'
import { HostAway } from './hosts.ts'
import { RECEIVE, refsOf } from './proxy.ts'
import type { AccessUse, NoAccess } from './service.ts'
import { PersonRefusal } from './words.ts'
import type { PersonRepository } from './workspace.ts'

const ANSWER_MS = 20_000
const USER_AGENT = 'nexgile-platform'

async function answerTo(deps: AppDeps, repository: PersonRepository, authorization: string, signal: AbortSignal): Promise<true | ReturnType<typeof refusalOf>> {
  const { res } = await refsOf({ deps, repository, userAgent: USER_AGENT, signal }, RECEIVE, authorization)
  if (res.status === 200 && res.headers.get('content-type')?.startsWith(`application/x-${RECEIVE}-advertisement`)) {
    // the list of its branches can be long, and nobody needs it here
    await res.body?.cancel().catch(() => {})
    return true
  }
  const no = refusalOf(res.status, res.headers, (await res.text().catch(() => '')).slice(0, 20_000))
  if (no) return no
  throw new HostAway(`The Git server did not say who may push (${res.status}).`)
}

/** `needs`: their account there gives no access now, so nobody can say it. Throws `HostAway`. */
export async function mayPersonPush(deps: AppDeps, who: { orgId: string; userId: string }, repository: PersonRepository, use: AccessUse = 'work'): Promise<boolean | { needs: NoAccess }> {
  const signal = AbortSignal.timeout(ANSWER_MS)
  let refused: string | null = null
  for (;;) {
    const access = await deps.personGit.accessOf(who, repository.baseUrl, signal, refused, use)
    if ('needs' in access) return { needs: access.needs }
    const said = await answerTo(deps, repository, personAuthorization(repository, access.token), signal)
    if (said === true) return true
    if (said === 'ended' && refused === null) {
      refused = access.token
      continue
    }
    if (said !== 'ended' && said !== 'sso') return false
    await deps.personGit.noteRefused(who, repository.baseUrl, access.token, said)
    return { needs: said }
  }
}

/** False too while the connection has no access that works. Null: only a relay reaches the server, and passes no such question on. Throws `HostAway`. */
export async function mayConnectionPush(deps: AppDeps, orgId: string, repository: PersonRepository): Promise<boolean | null> {
  if (repository.isRelayed) return null
  try {
    const { authorization } = await ownAccess({ deps, who: { orgId }, repository })
    return (await answerTo(deps, repository, authorization, AbortSignal.timeout(ANSWER_MS))) === true
  } catch (err) {
    if (err instanceof PersonRefusal) return false
    throw err
  }
}
