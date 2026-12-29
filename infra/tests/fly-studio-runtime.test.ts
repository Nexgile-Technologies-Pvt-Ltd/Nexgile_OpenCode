/**
 * Studio's test Runtime of staging on Fly.io (infra/fly/staging/studio-runtime; docs/cloud/fly.md, "Studio's test
 * Runtime"): the Runtime in which every organisation of staging may try a draft (docs/agents/try-a-draft.md, "Without
 * a Runtime of your own"). Its files are held to what makes that safe: an area for tests alone, made-up business
 * systems that get no secret, three programs that each run as a user of their own, nothing that listens for another
 * machine, and no secret in the repository.
 *
 *   bun test ./infra/tests/fly-studio-runtime.test.ts
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseSettings } from '../../apps/agent-runtime/src/settings.ts'
import { parseDockerfile, safetyProblems } from '../dockerfile-rules.ts'
import { ROOT } from '../image-rules.ts'

const FOLDER = join(ROOT, 'infra/fly/staging/studio-runtime')
const read = (name: string): string => readFileSync(join(FOLDER, name), 'utf8')
const guide = readFileSync(join(ROOT, 'docs/cloud/fly.md'), 'utf8')

/** Made-up values for the variables that the settings read: none of them is a secret of anything. */
const MADE_UP = {
  AGENTS_DATABASE_URL: 'postgres://agents_program:made-up@127.0.0.1:5432/nexgile_agents',
  AGENTS_DATABASE_OWNER_URL: 'postgres://agents_owner:made-up@127.0.0.1:5432/nexgile_agents',
  AGENTS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  DEEPSEEK_API_KEY: 'made-up',
  LEDGERLY_KEY: 'made-up',
}
const settings = parseSettings(read('runtime.yaml'), { file: join(FOLDER, 'runtime.yaml'), folder: FOLDER, env: MADE_UP })
const isThisMachine = (address: string): boolean => new URL(address).hostname === '127.0.0.1'

describe('the settings of staging\'s test Runtime (runtime.yaml)', () => {
  test('the Runtime\'s own reader takes them', () => {
    expect(settings.areas.map(area => area.id)).toEqual(['try-out'])
  })

  test('every area is for tests: the operator\'s mark refuses a Runtime with an area for real work', () => {
    expect(settings.areas.every(area => area.forTests)).toBe(true)
  })

  test('Studio of staging may order tries, and nothing else', () => {
    expect(settings.studio).toEqual({ address: 'https://app.staging.nexgileaidynamics.com', orders: ['try'], onPages: false, tellsConsole: false, testDatabase: null, contentRules: null, keepsBack: [] })
  })

  test('nobody opens it from another machine: it listens on 127.0.0.1, and its sign-in service cannot exist', () => {
    expect(settings.listen).toEqual({ host: '127.0.0.1', port: 4150 })
    expect(settings.address.origin).toBe('http://127.0.0.1:4150')
    expect(settings.development).toBeNull()
    // RFC 2606 keeps .invalid for names that never exist
    expect(new URL(settings.signIn!.issuer).hostname.endsWith('.invalid')).toBe(true)
  })

  test('every business system is a made-up one in the same Machine, and each try gets one of its own', () => {
    const connections = settings.areas.flatMap(area => area.connections)
    expect(connections.length).toBeGreaterThan(0)
    for (const connection of connections) {
      expect(isThisMachine((connection.settings as { url: string }).url)).toBe(true)
      expect(connection.test).not.toBeNull()
      expect(isThisMachine(connection.test!.worlds)).toBe(true)
    }
  })

  test('no secret stands in the file: without the variables the reader names each one that is missing', () => {
    let message = ''
    try {
      parseSettings(read('runtime.yaml'), { folder: FOLDER, env: {} })
    } catch (error) {
      message = (error as Error).message
    }
    for (const name of ['AGENTS_DATABASE_URL', 'AGENTS_DATABASE_OWNER_URL', 'AGENTS_ENCRYPTION_KEY']) expect(message).toContain(name)
    expect(read('runtime.yaml')).not.toMatch(/postgres(ql)?:\/\//)
  })

  test('each variable it reads is made by env.sh or is a secret that the guide lists', () => {
    const names = [...read('runtime.yaml').matchAll(/\{\s*env:\s*([A-Z0-9_]+)\s*\}/g)].map(match => match[1]!)
    expect([...new Set(names)].sort()).toEqual(Object.keys(MADE_UP).sort())
    const made = [...read('env.sh').matchAll(/^export ([A-Z0-9_]+)=/gm)].map(match => match[1]!)
    for (const name of names) expect(made.includes(name) || guide.includes(`| \`${name}\` |`)).toBe(true)
    // what env.sh makes the two addresses from
    for (const name of ['AGENTS_OWNER_PASSWORD', 'AGENTS_PROGRAM_PASSWORD']) expect(guide).toContain(`| \`${name}\` |`)
  })
})

describe('the image and the start of staging\'s test Runtime', () => {
  const instructions = parseDockerfile(read('Dockerfile'))
  const start = read('start.sh')

  test('the image file keeps the safety rules, but for its user: it starts as root', () => {
    // start.sh prepares the volume as root, as the image of staging's database does, and runs each program as a
    // user of its own (the next test)
    expect(safetyProblems(instructions)).toEqual(['the final stage has no USER line (the image would run as root)'])
    expect(instructions.filter(instruction => instruction.keyword === 'ENTRYPOINT').map(instruction => instruction.args)).toEqual(['["nexgile-sandbox-start"]'])
  })

  test('each of the three programs runs as a user of its own, and none as root', () => {
    expect(start).toMatch(/gosu postgres postgres -D \/data\/pgdata/)
    expect(start).toMatch(/gosu 10002:10002 bun --no-env-file \/opt\/made-up\/fake-business\.js/)
    expect(start).toMatch(/exec gosu 10001:10001 nexgile-agent-runtime run/)
    expect(read('sandbox-runtime.sh')).toMatch(/exec gosu 10001:10001 nexgile-agent-runtime "\$@"/)
  })

  test('the made-up business systems get an empty environment: no secret, and no NEXGILE_ENV that would stop them', () => {
    const line = start.split('\n').find(candidate => candidate.includes('/opt/made-up/fake-business.js'))!
    expect(line.startsWith('env -i ')).toBe(true)
    expect(line).not.toMatch(/AGENTS_|DEEPSEEK|NEXGILE_ENV/)
    expect(read('fly.toml')).not.toMatch(/^\s*NEXGILE_ENV\s*=/m)
  })

  test('the Runtime does not get the two database passwords apart from its two addresses', () => {
    const runtime = start.slice(start.indexOf('--- 3. The Runtime'))
    expect(runtime).toMatch(/unset AGENTS_OWNER_PASSWORD AGENTS_PROGRAM_PASSWORD\n[^)]*exec gosu 10001:10001/)
  })

  test('PostgreSQL listens on 127.0.0.1 alone, and takes the two logins from this Machine only', () => {
    expect(start).toMatch(/-c listen_addresses=127\.0\.0\.1 /)
    const rules = read('pg_hba.conf').split('\n').map(line => line.trim()).filter(line => line !== '' && !line.startsWith('#'))
    expect(rules.length).toBeGreaterThan(0)
    for (const rule of rules) {
      const words = rule.split(/\s+/)
      if (words[0] === 'local') expect(words).toEqual(['local', 'all', 'postgres', 'peer'])
      else expect([words[0], words[3], words[4]]).toEqual(['host', '127.0.0.1/32', 'scram-sha-256'])
    }
  })

  test('the app has no service, so Fly.io passes nothing to it, and its deploy asks for no public address', () => {
    const app = read('fly.toml')
    expect(app).toMatch(/^app = "nexgile-staging-studio-runtime"$/m)
    expect(app).not.toMatch(/^\s*\[\[?(http_service|services)/m)
    expect(app).toContain('fly deploy --remote-only --ha=false --no-public-ips')
    expect(app).toMatch(/^\s*destination = "\/data"$/m)
  })
})
