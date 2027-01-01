/**
 * MCH-9 (#2334): what is in the program that runs as root on a customer's machine. A file of platform-api that is not in this list must not come into it unseen: how a
 * runner is started is shared, and nothing that knows a database, an account or a secret of ours is.
 */
import { beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const root = resolve(import.meta.dir, '../../..')
let inputs: string[]
let text: string
beforeAll(async () => {
  const built = await Bun.build({ entrypoints: [join(root, 'apps/own-machine/src/main.ts')], target: 'bun', metafile: true })
  inputs = Object.keys((built as unknown as { metafile: { inputs: Record<string, unknown> } }).metafile.inputs).map((path) => relative(root, resolve(process.cwd(), path)).replaceAll('\\', '/'))
  text = await built.outputs[0]!.text()
})

test('one package, and no other', () => {
  expect([...new Set(inputs.flatMap((path) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1] ?? []))]).toEqual(['zod'])
})

test('of platform-api what both sides say to each other, and how runners are started with Docker', () => {
  expect(inputs.filter((path) => path.startsWith('apps/platform-api/')).map((path) => path.slice('apps/platform-api/src/'.length)).toSorted()).toEqual([
    'modules/own-machines/wire/http.ts',
    'modules/own-machines/wire/messages.ts',
    'modules/own-machines/wire/mux.ts',
    'modules/own-machines/wire/release.ts',
    'modules/own-machines/wire/sockets.ts',
    'modules/runners/provider.ts',
    'modules/runners/providers/der.ts',
    'modules/runners/providers/docker-copies.ts',
    'modules/runners/providers/docker-kvm.ts',
    'modules/runners/providers/docker-security.ts',
    'modules/runners/providers/docker-snapshots.ts',
    'modules/runners/providers/docker.ts',
    'modules/runners/providers/runner-ca.ts',
    'modules/runners/providers/runner-host.ts',
    'modules/runners/volume-copies.ts',
    'modules/runners/volume-snapshots.ts',
    'signed-link/signatures.ts',
  ])
  expect(inputs.filter((path) => !/^(?:apps\/(?:own-machine|platform-api)\/|apps\/cloud-runner\/src\/egress-allow-list\.ts$|infra\/runner\/security\/|packages\/(?:platform-client|redaction|shared)\/src\/|.*node_modules\/)/.test(path))).toEqual([])
})

test('no other computer reaches it: its doors are Unix sockets, and where the system has none for them (MCH-11), ports of this computer alone that want a word', () => {
  const serves = text.split('Bun.serve(').slice(1).map((after) => after.slice(0, 600))
  expect(serves).toHaveLength(3)
  const [control, door, keeper] = serves as [string, string, string]
  for (const one of serves) expect(one).toMatch(/unix: path|hostname: "127\.0\.0\.1",\s+port: 0/)
  for (const one of serves) expect(one.match(/hostname: "(?!127\.0\.0\.1")/)).toBeNull()
  // every account of this computer may knock at a port: control and keeper want the word of a file that only the service reads; what comes through a door has the runner's own token
  for (const one of [control, keeper]) expect(one).toContain('request.headers.get("authorization") !== `Bearer ${word')
  expect(door).toContain('through(this.o, workspace, request)')
  const listens = text.split('.listen(').slice(1).map((after) => after.slice(0, 15))
  expect(listens).toEqual(Array.from({ length: text.split('createServer(').length - 1 }, () => '0, "127.0.0.1",'))
  for (const word of ['node:http2', 'node:cluster', 'eval(']) expect([word, text.includes(word)]).toEqual([word, false])
})

test('the confinement of a runner is in it, word for word', () => {
  for (const file of ['apparmor-runner', 'load-apparmor.sh']) expect(inputs).toContain(`infra/runner/security/${file}`)
  expect(text).toContain('profile nexgile-runner')
  expect(text).toContain('SCMP_ACT_ERRNO')
})

test('the image is built from all of them', () => {
  const folders = [...readFileSync(join(root, 'infra/Dockerfile.machine'), 'utf8').matchAll(/^COPY (\S+) \1$/gm)].map(([, folder]) => folder!).concat('apps/own-machine/package.json')
  expect(folders).toContain('apps/own-machine/src')
  expect(inputs.filter((path) => !path.includes('node_modules/') && !folders.some((folder) => path === folder || path.startsWith(`${folder}/`)))).toEqual([])
})
