/** The test of a connection to a Git server (CNX-1): whether it takes the token, whether the repositories are there, and whether the account may push to them. */
import { type ConnectionTest, notAsked, notTested, type Said, saidNo, saidYes, type TestAsked } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { HttpWay, type HttpWayOptions } from '../http/way.ts'
import { aboutSignIn, oldOf, orFailure, signInAt, TEST_MS, testOverHttp } from '../test-over-http.ts'
import { HOSTS } from './hosts/index.ts'
import { Repository } from './repository.ts'
import { type GitWay, GitWaySchema, NAME_OF_SERVER } from './settings.ts'

/** So many repositories are looked at. With 500 of them, nobody waits for all. */
const LOOKS = 10

export async function testGit(options: HttpWayOptions, { signal, ...given }: TestAsked): Promise<ConnectionTest> {
  const asked = { ...given, forPerson: null }
  const way = new HttpWay<GitWay>(GitWaySchema, options)
  const known = await orFailure(way.lookedUp(asked))
  if (known instanceof CallFailure) return notAsked(known)
  const { settings } = known
  const { server, repositories, site, sign_in: signIn } = settings
  const names = repositories.filter((one) => !one.includes('*')).slice(0, LOOKS)
  const pathOf = (name: string): string => HOSTS[server]?.pathOf(name) ?? `/${name.split('/').map(encodeURIComponent).join('/')}.git`
  // what a stranger gets for a repository shows whether the token is looked at. Without a name, only that the server is there
  const address = names.length === 0 ? `${site}/` : `${site}${pathOf(names[0]!)}/info/refs?service=git-receive-pack`
  return testOverHttp({
    system: `the system "${asked.connection}"`, address, fetch: options.fetch ?? globalThis.fetch, ...(settings.ca !== undefined && { ca: settings.ca }),
    async look(uses, door) {
      const missing: CallFailure[] = []
      let canPush: CallFailure | null = null
      const outcome = await way.run('read', { ...asked, uses, timeoutMs: TEST_MS }, async (system) => {
        for (const name of names) {
          const one = new Repository(system, name, pathOf(name))
          const read = await orFailure(one.branches())
          if (read instanceof CallFailure) {
            if (read.code !== 'not_found') throw read
            missing.push(read)
          } else if (signIn !== 'none' && canPush === null) {
            const push = await orFailure(one.branchesToPush())
            if (push instanceof CallFailure) canPush = push
          }
        }
        return { kind: 'done', output: null, at: '', version: null, more: false, notes: [] }
      }, signal)
      const failure = outcome.kind === 'done' ? (missing[0] ?? null) : outcome
      const said = failure && missing.length === 0 ? aboutSignIn(failure) : null
      if (said) return said
      const count = names.length
      const canRead: Said = failure ? saidNo(failure)
        : count === 0 ? notTested(`Every repository of an owner is allowed (${repositories.slice(0, 3).join(', ')}), so there is none to look at.`)
          : saidYes(count === 1 ? 'The repository is there.' : `${count} repositories are there.`, { count })
      const refused = canPush as CallFailure | null
      return {
        signIn: count === 0 ? notTested(`Nobody knows yet whether ${NAME_OF_SERVER[server]} takes the token: that shows at the first repository.`) : signInAt(door, { isIn: failure === null }),
        canRead,
        warnings: refused ? [refused.message] : [],
      }
    },
    old: () => oldOf(way.lookedUp(asked)),
  }, signal)
}
