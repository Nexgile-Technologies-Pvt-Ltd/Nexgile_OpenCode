/**
 * The Kerberos of a small company, for tests: MIT's own programs with a realm of their own, on this machine alone. On Debian and Ubuntu they are in the
 * packages krb5-kdc, krb5-admin-server and krb5-user.
 */
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface TestKerberos {
  realm: string
  /** For the environment of whoever asks: without `ticket` there is none yet. */
  env(more?: { ticket?: string; keys?: string }): Record<string, string>
  /** Makes an account, and gives the file with its keys. */
  account(name: string): Promise<string>
  /** Gets a ticket for an account, as `kinit` does it, and says where it is. `life`: such as `5s`. */
  ticket(name: string, keys: string, life?: string): Promise<string>
  /** Looks at a proof for the service of this file of keys. */
  look(keys: string): (proof: Buffer) => Promise<{ who: string; answer: Buffer } | null>
  /** Stops the machine that gives the tickets, or starts it again. */
  away(isAway: boolean): Promise<void>
  stop(): Promise<void>
}

const REALM = 'ACME.TEST'
/** The programs of an administrator are not in the path of every account. */
const PATH = `${process.env.PATH ?? ''}:/usr/sbin:/sbin`

export async function startKerberos(): Promise<TestKerberos> {
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-kerberos-'))
  const port = await freePort()
  const at = (name: string) => join(folder, name)
  await writeFile(at('krb5.conf'), `[libdefaults]\n default_realm = ${REALM}\n dns_lookup_kdc = false\n dns_lookup_realm = false\n rdns = false\n dns_canonicalize_hostname = false\n[realms]\n ${REALM} = {\n  kdc = 127.0.0.1:${port}\n }\n`)
  await writeFile(at('kdc.conf'), `[kdcdefaults]\n kdc_listen = 127.0.0.1:${port}\n kdc_tcp_listen = 127.0.0.1:${port}\n[realms]\n ${REALM} = {\n  database_name = ${at('principal')}\n  key_stash_file = ${at('stash')}\n  acl_file = ${at('acl')}\n }\n`)
  const own = { KRB5_CONFIG: at('krb5.conf'), KRB5_KDC_PROFILE: at('kdc.conf') }
  const run = async (program: string, args: string[], more: Record<string, string> = {}, input: Uint8Array | null = null): Promise<string> => {
    let child
    try {
      child = Bun.spawn([program, ...args], { env: { PATH, ...own, ...more }, stdin: input ?? 'ignore', stdout: 'pipe', stderr: 'pipe' })
    } catch (error) {
      throw new Error(`This test needs the programs of Kerberos: "apt-get install krb5-kdc krb5-admin-server krb5-user" (${program})`, { cause: error })
    }
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    if (code !== 0) throw new Error(`${program} ended with ${code}: ${err.trim()}`)
    return out
  }
  await run('kdb5_util', ['create', '-s', '-r', REALM, '-P', randomBytes(12).toString('hex')])
  let kdc: ReturnType<typeof Bun.spawn> | null = null
  const away = async (isAway: boolean) => {
    if (isAway) {
      kdc?.kill()
      await kdc?.exited
      kdc = null
      return
    }
    kdc ??= Bun.spawn(['krb5kdc', '-n'], { env: { PATH, ...own }, stdout: 'ignore', stderr: 'ignore' })
    await answers(port)
  }
  await away(false)
  let made = 0
  return {
    realm: REALM,
    // a file of its own each time: whoever gets a ticket by its keys writes it there
    env: ({ ticket = at(`none-${++made}`), keys } = {}) => ({ KRB5_CONFIG: own.KRB5_CONFIG, KRB5CCNAME: ticket, ...(keys !== undefined && { KRB5_CLIENT_KTNAME: keys }) }),
    async account(name) {
      const keys = at(`keys-${++made}`)
      await run('kadmin.local', ['-q', `addprinc -randkey ${name}`])
      await run('kadmin.local', ['-q', `ktadd -k ${keys} ${name}`])
      return keys
    },
    async ticket(name, keys, life = '1h') {
      const ticket = at(`ticket-${++made}`)
      await run('kinit', ['-k', '-t', keys, '-c', ticket, '-l', life, name])
      return ticket
    },
    look: (keys) => async (proof) => {
      const said = JSON.parse(await run(process.execPath, [join(import.meta.dirname, 'kerberos-look.ts')], { KRB5_KTNAME: keys, KRB5RCACHETYPE: 'none' }, proof)) as { who: string; answer: string } | { no: number }
      return 'no' in said ? null : { who: said.who, answer: Buffer.from(said.answer, 'base64') }
    },
    away,
    async stop() {
      await away(true)
      await rm(folder, { recursive: true, force: true })
    },
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer().once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })
}
async function answers(port: number): Promise<void> {
  for (const end = Date.now() + 10_000; ; await Bun.sleep(50)) {
    try {
      const socket = await Bun.connect({ hostname: '127.0.0.1', port, socket: { data() {} } })
      socket.end()
      return
    } catch (error) {
      if (Date.now() > end) throw error
    }
  }
}
