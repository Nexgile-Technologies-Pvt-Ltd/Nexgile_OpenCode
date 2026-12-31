/**
 * PRQ-6: a pull request that a session opens in the name of the person who works there. The runner says what it shall say, and the
 * platform opens it with the person's access, in a repository of the workspace. It opens one, and does nothing else as them.
 */
import type { RunnerPersonPull } from '@nexgile/platform-client/internal'
import { HostRefused, type NewPull, type PersonWork } from './hosts.ts'
import type { PersonGit } from './service.ts'
import { accountNeeded, hostName, PersonRefusal } from './words.ts'
import type { PersonRepository, Worker } from './workspace.ts'

export async function openPull(deps: { people: PersonGit; work: PersonWork }, who: Worker, repository: PersonRepository, pull: NewPull, signal: AbortSignal): Promise<RunnerPersonPull> {
  const { people, work } = deps
  const host = hostName(repository)
  let refused: string | null = null
  for (;;) {
    const access = await people.accessOf(who, repository.baseUrl, signal, refused)
    if ('needs' in access) throw accountNeeded(access.needs, repository)
    const { login } = access.account
    try {
      return await work.openPull({ repository, token: access.token, login, signal }, pull)
    } catch (err) {
      if (!(err instanceof HostRefused)) throw err
      const { refusal } = err
      if (refusal === 'words') throw new PersonRefusal(400, `${host} did not open the pull request: ${err.message.slice(0, 1_000)}`)
      if (refusal === 'ended' && refused === null) {
        refused = access.token
        continue
      }
      if (refusal === 'ended' || refusal === 'sso') {
        await people.noteRefused(who, repository.baseUrl, access.token, refusal)
        throw accountNeeded(refusal, repository)
      }
      throw new PersonRefusal(403, `${host} does not let ${login} open a pull request in ${repository.fullName}. It was opened in nobody's name. Somebody who manages the repository there can give ${login} the right to write to it.`)
    }
  }
}
