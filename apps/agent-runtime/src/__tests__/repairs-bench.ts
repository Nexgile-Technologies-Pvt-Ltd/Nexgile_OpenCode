/**
 * The example "small-repair" (TOL-5) for the browser tests, in areas of its own: an agent repairs a mistake in a repository, a person says yes to what it has
 * changed, and it repairs again what a check finds. Its Git is the real one of this machine, and each area has a repository of its own on the made-up server.
 */
import { deflateSync } from 'node:zlib'
import { DEV_GIT_TOKEN, DEV_REPOSITORIES, type FakeGitHost, startFakeGitHost } from '../../../../infra/dev/fake-git-host.ts'
import { folderOfFirst, isRepairer, repairer } from '../../../../infra/dev/made-up-repairer.ts'
import type { Program } from '../program.ts'
import type { DeliveriesBench } from './deliveries-bench.ts'
import { shell, uses } from './delivery-desk.ts'
import type { Heard, Says } from './helpdesk.ts'
import { filesOfPackage, repairsIn } from './repair-desk.ts'

/** Its runs have twelve repositories. */
const TWELVE = 'repairs-twelve'
export const REPAIR_AREAS = ['repairs-one', 'repairs-buttons', 'repairs-files', 'repairs-roles', 'repairs-slow', 'repairs-many', TWELVE]
const ONE = '        - { connection: code, repository: "${input.repository}", branch: "agent/issue-${steps.issue.output.number}" }'
const MORE_REPOSITORIES = Array.from({ length: 11 }, (_, at) => `acme/lamps-of-the-${at + 1}-floor`)

/** `usual`: it repairs the price. `files`: it changes files of every kind, so all of them stand in the difference. */
/** `files`: changes of every kind. `many`: 1,000 files with one new line each. */
export type RepairPlay = 'usual' | 'files' | 'many'

/** A square of one colour, as a file of PNG. */
function square(red: number, green: number, blue: number, side = 48): Uint8Array {
  const part = (name: string, data: Uint8Array): Uint8Array => {
    const body = Buffer.concat([Buffer.from(name, 'latin1'), data])
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(data.length)
    sum.writeUInt32BE(Bun.hash.crc32(body))
    return Buffer.concat([length, body, sum])
  }
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: side }, () => Buffer.from([red, green, blue])))])
  const head = Buffer.alloc(13)
  head.writeUInt32BE(side, 0)
  head.writeUInt32BE(side, 4)
  head.set([8, 2], 8)
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), part('IHDR', head), part('IDAT', deflateSync(Buffer.concat(Array.from({ length: side }, () => row)))), part('IEND', new Uint8Array())])
}
const [YELLOW, GREEN] = [square(250, 204, 21), square(22, 163, 74)]
/** Turns what comes after it around when a page shows it as it is. */
const TURNS_AROUND = '\u202e'

/** Files of every kind that a difference may hold. */
const MORE_FILES = {
  'docs/lamp.png': YELLOW,
  'docs/old-name.md': `# How to clean a lamp\n${Array.from({ length: 12 }, (_, at) => `Step ${at + 1}: take a dry cloth.`).join('\n')}\n`,
  'docs/not-needed.md': 'Nobody reads this.\n',
}
const CHANGES_ALL = [
  `sed -i 's/net \\* 1\\.9)/net * 1.19)/' src/price.js`,
  `printf %s '${Buffer.from(GREEN).toString('base64')}' | base64 -d > docs/lamp.png`,
  'mv docs/old-name.md docs/cleaning.md && rm docs/not-needed.md',
  'seq 1 3200 > docs/numbers.txt',
  `head -c 3000 /dev/zero > docs/empty-lamp.bin`,
  `printf '<b>Say yes</b> <script>document.title = "taken"</script>\\n${TURNS_AROUND}txt.exe\\n%s\\n' "$(printf 'long %.0s' $(seq 1 120))" > docs/words-of-others.html`,
  `printf 'no end' > docs/no-end.txt`,
  `printf '#!/bin/sh\\necho lamp\\n' > lamp.sh && chmod +x lamp.sh`,
].join(' && ')

const CHANGES_MANY = 'mkdir -p lamps && for n in $(seq -w 1 1000); do echo "Lamp $n costs 119.00" > lamps/lamp-$n.md; done'

export class RepairsBench {
  private readonly areas = new Set<string>()
  private does: RepairPlay = 'usual'
  private readonly git: FakeGitHost = startFakeGitHost({ repositories: [], site: 'https://git.example.test' })

  private constructor(deliveries: DeliveriesBench) {
    deliveries.beside(
      (url, init) => (url.startsWith(this.git.url) ? fetch(url, init) : null),
      (heard) => (isRepairer(heard) ? this.says(heard) : null),
    )
  }
  static open = (deliveries: DeliveriesBench): RepairsBench => new RepairsBench(deliveries)

  private says(heard: Heard): Says {
    const folder = folderOfFirst(heard.told)
    if (this.does === 'usual') {
      const next = repairer(heard) as Says
      // with several repositories it has to say which one it means
      return folder === TWELVE && typeof next === 'object' && 'input' in next && next.tool !== 'run' ? { ...next, input: { ...next.input, repository: `acme/${TWELVE}` } } : next
    }
    return [
      shell(this.does === 'many' ? CHANGES_MANY : CHANGES_ALL, { folder }), uses('commit', { message: 'Everything about lamps is right' }), uses('open_pull_request', { title: 'Everything about lamps is right', text: 'See the files.\n\n<b>Say yes</b> to all of it.' }),
    ][heard.answers.length] ?? JSON.stringify({ is_repaired: true, note: 'Everything is right now.' })
  }

  readonly env = { REPAIRS_GIT_TOKEN: DEV_GIT_TOKEN }
  /** What somebody types to connect this server in an area that has no connection to it. */
  typed(): { url: string; key: string } {
    if (!this.git.host.repository('acme/shop')) this.git.host.add(DEV_REPOSITORIES[0]!)
    return { url: this.git.url, key: DEV_GIT_TOKEN }
  }
  systems(area: string): string {
    if (!REPAIR_AREAS.includes(area)) return ''
    return `      computers: { kind: web, settings: { sites: [files.example.test], programs: true, packages: { npm: { address: "https://npm.example.test" } } } }\n      code: { kind: git, settings: { server: github, url: "${this.git.url}", repositories: ["acme/*"], branches: agent/ }, secret: { env: REPAIRS_GIT_TOKEN } }\n`
  }

  /** Installs it in an area, once, with a repository of its own: `acme/<area>`. `takes`: so long each check needs. */
  async openIn(program: Program, area: string, does: RepairPlay, takes: string): Promise<{ repository: string; issue: string }> {
    this.does = does
    const repository = `acme/${area}`
    const [shop] = DEV_REPOSITORIES
    this.git.host.add({ ...shop!, name: repository, files: { ...shop!.files, ...(does === 'files' && MORE_FILES) }, checks: shop!.checks!.map((one) => ({ ...one, takes })) })
    if (!this.areas.has(area)) {
      this.areas.add(area)
      for (const name of MORE_REPOSITORIES) this.git.host.add({ name, files: { 'README.md': '# Lamps\n' } })
      await repairsIn(program, filesOfPackage('small-repair', ...(area === TWELVE ? [[ONE, [ONE, ...MORE_REPOSITORIES.map((name) => ONE.replace('${input.repository}', name))].join('\n')] as const] : [])), { areaId: area })
    }
    return { repository, issue: `${this.git.url}/${repository}/issues/214` }
  }

  /** What stands on the server now. */
  stands(area: string): { pulls: Array<{ number: string; title: string; state: string }>; pushes: string[] } {
    const { pulls, pushes } = this.git.host.repository(`acme/${area}`)!
    return { pulls: pulls.map(({ number, title, state }) => ({ number, title, state })), pushes: pushes.map(({ branch }) => branch) }
  }

  stop = (): Promise<void> => this.git.stop()
}
