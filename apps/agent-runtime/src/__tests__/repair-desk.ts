/**
 * The example "small-repair" (TOL-5): an agent repairs a mistake in a repository, opens a pull request and reads what the server checks. The workbench is
 * that of `delivery-desk.ts`, its Git is the real one of this machine, and the server is a made-up GitHub that asks for its token.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ownBenches, overService } from '@nexgile/agent-runtime/box/testing'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { DEV_GIT_TOKEN, DEV_REPOSITORIES, type FakeGitHost, startFakeGitHost } from '../../../../infra/dev/fake-git-host.ts'
import type { TestRepository } from '@nexgile/agent-spec/schema'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { DeliveryDesk, deliveryIn, shell, uses } from './delivery-desk.ts'
import type { Heard, Says } from './helpdesk.ts'

const FIXTURES = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1')
/** A package with some of its words changed, in each file where they stand and in the names of its files. */
export function filesOfPackage(name: string, ...changes: ReadonlyArray<readonly [from: string, to: string]>): Map<string, Uint8Array> {
  const folder = join(FIXTURES, name)
  const texts = new Map([...new Bun.Glob('**/*').scanSync(folder)].map((file) => [file.replaceAll('\\', '/'), readFileSync(join(folder, file), 'utf8')]))
  for (const [from] of changes) if (![...texts.values()].some((text) => text.includes(from))) throw new Error(`The package has nothing like ${from}`)
  const changed = (text: string): string => changes.reduce((all, [from, to]) => all.replaceAll(from, to), text)
  return new Map([...texts].map(([path, text]) => [changed(path), new TextEncoder().encode(changed(text))]))
}

export class RepairDesk extends DeliveryDesk {
  readonly git: FakeGitHost
  /** The GitLab of the company, with repositories of its own. */
  readonly lab: FakeGitHost
  /** As the Runtime of a company asks for a box: over the port of the service. */
  readonly service: ReturnType<typeof overService>
  /** What the box itself has asked of the server, and with what. */
  readonly byBox: Array<{ path: string; authorization: string | null }> = []

  constructor({ repositories = DEV_REPOSITORIES, now }: { repositories?: readonly TestRepository[]; now?: () => Date } = {}) {
    super()
    this.git = startFakeGitHost({ repositories, ...(now && { now }) })
    this.lab = startFakeGitHost({ repositories: [], server: 'gitlab', ...(now && { now }) })
    this.benches = ownBenches({
      fetch: (url, init) => {
        this.byBox.push({ path: new URL(url).pathname, authorization: new Headers(init?.headers).get('authorization') })
        return url.startsWith(this.git.url) || url.startsWith(this.lab.url) ? fetch(url, init as RequestInit) : Promise.resolve(new Response('nothing', { status: 404 }))
      },
      sites: { inside: [], ports: [443], resolve: async () => ['203.0.113.7'] },
    })
    this.service = overService(this.benches.keeper)
  }

  /** The settings of the area with the server. `git`: beside the usual ones. */
  settingsWith = (git = '', { features = ['sealed_box', 'workbench', 'connections'] }: { features?: string[] } = {}) => (text: string): string =>
    this.settings({ features, connection: '{ sites: [files.example.test], programs: true, packages: { npm: { address: "https://npm.example.test" } } }' })(text)
      .replace('      ledgerly: {', `      code: { kind: git, settings: { server: github, url: "${this.git.url}", repositories: ["acme/*"], branches: agent/${git} }, secret: { env: GIT_TOKEN } }\n      ledgerly: {`)
      // the same server once more, under a name that no package knows
      .replace('      ledgerly: {', `      forge: { kind: git, settings: { server: github, url: "${this.git.url}", repositories: ["acme/*"], branches: agent/ }, secret: { env: GIT_TOKEN } }\n      ledgerly: {`)
      .replace('      ledgerly: {', `      lab: { kind: git, settings: { server: gitlab, url: "${this.lab.url}", repositories: ["acme/*"], branches: agent/ }, secret: { env: GIT_TOKEN } }\n      ledgerly: {`)
      .replace(/^ {4}features: \[.*workbench.*\]$/m, '$&\n    content: { places: { to_system: { phone: refuse }, from_outside: { email: hide } } }')
      .replace('      data-team: {', '      shop-team: { groups: [shop-team] }\n      shop-head: { groups: [shop-heads] }\n      data-team: {')

  /** The same for a program of its own process, with the service of the boxes at this address. */
  override settingsOfProcess = (text: string, boxes = ''): string =>
    `${this.settingsWith()(text).replace('https://sign-in.example.com', `${this.world.origin}/issuer`).replace('https://studio.example.com', 'http://127.0.0.1:1')}${boxes}`

  readonly env = { GIT_TOKEN: DEV_GIT_TOKEN }

  override async stop(): Promise<void> {
    await this.git.stop()
    await this.lab.stop()
    await this.service.stop()
    await super.stop()
  }
}

/** Installs and activates it, and gives its agent and its workflow the access to the server. `connection`: which one of the area it is. */
export async function repairsIn(program: Program, files = filesOfPackage('small-repair'), { connection = 'code', who = ['agent repairer', 'workflow repair-issue'], name = 'small-repair', areaId = 'finance' }: { connection?: string; who?: string[]; name?: string; areaId?: string } = {}): Promise<string> {
  const releaseId = await deliveryIn(program, files, areaId)
  const sponsor = await addPerson(program, 'Sponsor', { [areaId]: ['builder'] })
  const until = new Date(program.runtime.clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of who.map((one) => one.split(' ') as ['agent' | 'workflow', string])) {
    const given = await program.runtime.identities.put(areaId, { kind, package: name, id, sponsor: sponsor.id, until, connections: { code: connection } }, { kind: 'person', id: 'test' })
    if (given.kind === 'refused') throw new Error(given.message)
  }
  return releaseId
}

export const DONE = JSON.stringify({ is_repaired: true, note: 'The tax was added as 90 percent.' })
/** The agent does these things one after the other. A function hears what the last one has answered. */
export const steps = (...all: Array<Says | ((heard: Heard) => Says | Promise<Says>)>) => (heard: Heard): Says | Promise<Says> => {
  const next = all[heard.answers.length] ?? DONE
  return typeof next === 'function' ? next(heard) : next
}
export { shell, uses }
/** The one that these tests run with. Which one a command finds by its name differs from machine to machine, and on some there is none. */
const NODE = Bun.which('node') ?? 'node'
/** Adds a test for the price and repairs it in the repository that lies in this folder. */
export const repairs = (folder = 'shop', price = '1.19'): Says[] => [
  shell(`cat >> test/price.test.js <<'END'
test('a lamp for 100.00 net costs 119.00', () => assert.equal(priceOf(10000), 11900))
END
sed -i 's/net \\* 1[.0-9]*/net * ${price}/' src/price.js && ${NODE} --test --test-reporter=tap 2>&1 | tail -8`, { folder }),
  uses('commit', { message: 'The price of a lamp has the right tax' }),
]
export const REQUEST: JsonObject = { title: 'The price of a lamp has the right tax', text: 'The tax was added as 90 percent. It is 19 percent now, and a test holds it.' }
