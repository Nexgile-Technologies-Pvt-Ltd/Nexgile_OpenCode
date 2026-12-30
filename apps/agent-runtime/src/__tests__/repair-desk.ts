/**
 * The example "small-repair" (TOL-5): an agent repairs a mistake in a repository, opens a pull request and reads what the server checks. The workbench is
 * that of `delivery-desk.ts`, its Git is the real one of this machine, and the server is a made-up GitHub that asks for its token.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ownBenches } from '@nexgile/agent-runtime/box/testing'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { DEV_GIT_TOKEN, DEV_REPOSITORIES, type FakeGitHost, startFakeGitHost } from '../../../../infra/dev/fake-git-host.ts'
import type { TestRepository } from '../../../../packages/agent-spec/src/schema/index.ts'
import { DeliveryDesk, shell, uses } from './delivery-desk.ts'
import type { Heard, Says } from './helpdesk.ts'

const FIXTURES = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1')
/** A package with some of its words changed, in each file where they stand. */
export function filesOfPackage(name: string, ...changes: ReadonlyArray<readonly [from: string, to: string]>): Map<string, Uint8Array> {
  const folder = join(FIXTURES, name)
  const texts = new Map([...new Bun.Glob('**/*').scanSync(folder)].map((file) => [file.replaceAll('\\', '/'), readFileSync(join(folder, file), 'utf8')]))
  for (const [from] of changes) if (![...texts.values()].some((text) => text.includes(from))) throw new Error(`The package has nothing like ${from}`)
  return new Map([...texts].map(([path, text]) => [path, new TextEncoder().encode(changes.reduce((all, [from, to]) => all.replaceAll(from, to), text))]))
}

export const GIT_SITE = 'https://git.example.test'

export class RepairDesk extends DeliveryDesk {
  readonly git: FakeGitHost
  /** What the box itself has asked of the server, and with what. */
  readonly byBox: Array<{ path: string; authorization: string | null }> = []

  constructor(repositories: readonly TestRepository[] = DEV_REPOSITORIES) {
    super()
    this.git = startFakeGitHost({ repositories })
    this.git.site = GIT_SITE
    const toServer = (url: string): string => url.replace(GIT_SITE, this.git.url)
    const outside = this.world.fetch
    this.world.fetch = ((url: string | URL | Request, init?: RequestInit) => (String(url).startsWith(GIT_SITE) ? fetch(toServer(String(url)), init) : outside(url as string, init))) as typeof outside
    this.benches = ownBenches({
      fetch: (url, init) => {
        this.byBox.push({ path: new URL(url).pathname, authorization: new Headers(init?.headers).get('authorization') })
        return url.startsWith(GIT_SITE) ? fetch(toServer(url), init as RequestInit) : Promise.resolve(new Response('nothing', { status: 404 }))
      },
      sites: { inside: [], ports: [443], resolve: async () => ['203.0.113.7'] },
    })
  }

  /** The settings of the area with the server. `git`: beside the usual ones. */
  settingsWith = (git = '', { features = ['sealed_box', 'workbench', 'connections'] }: { features?: string[] } = {}) => (text: string): string =>
    this.settings({ features, connection: '{ sites: [files.example.test], programs: true, packages: { npm: { address: "https://npm.example.test" } } }' })(text)
      .replace('      ledgerly: {', `      code: { kind: git, settings: { server: github, url: "${GIT_SITE}", repositories: ["acme/*"], branches: agent/${git} }, secret: { env: GIT_TOKEN } }\n      ledgerly: {`)
      .replace('      data-team: {', '      shop-team: { groups: [shop-team] }\n      shop-head: { groups: [shop-heads] }\n      data-team: {')

  readonly env = { GIT_TOKEN: DEV_GIT_TOKEN }

  override async stop(): Promise<void> {
    await this.git.stop()
    await super.stop()
  }
}

export const DONE = JSON.stringify({ is_repaired: true, note: 'The tax was added as 90 percent.' })
/** The agent does these things one after the other. A function hears what the last one has answered. */
export const steps = (...all: Array<Says | ((heard: Heard) => Says | Promise<Says>)>) => (heard: Heard): Says | Promise<Says> => {
  const next = all[heard.answers.length] ?? DONE
  return typeof next === 'function' ? next(heard) : next
}
export { shell, uses }
export const TEST = "\ntest('a lamp for 100.00 net costs 119.00', () => assert.equal(priceOf(10000), 11900))\n"
/** Repairs the price in the repository that lies in this folder. */
export const repairs = (folder = 'shop', price = '1.19'): Says[] => [
  shell(`printf '%s' ${JSON.stringify(TEST).replaceAll("'", `'\\''`).replace(/^"|"$/g, "'").replaceAll('\\n', '\n')} >> test/price.test.js && sed -i 's/1\\.9/${price}/' src/price.js && node --test 2>&1 | tail -8`, { folder }),
  uses('commit', { message: 'The price of a lamp has the right tax' }),
]
export const REQUEST: JsonObject = { title: 'The price of a lamp has the right tax', text: 'The tax was added as 90 percent. It is 19 percent now, and a test holds it.' }
