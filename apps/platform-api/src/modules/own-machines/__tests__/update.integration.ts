/**
 * MCH-9 (#2334): new versions on a machine from end to end: programs that are packed as a customer gets them, releases that are signed as ours are
 * (`apps/own-machine/scripts/release.ts`), served by platform-api out of its folder, and real containers. The key is one that the test makes.
 *
 * What is slow or needs a clock (a version that finds no connection for five minutes, the hours of the night) is in apps/own-machine/test/updates.test.ts.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compile } from '../../../../../own-machine/scripts/build.ts'
import { newReleaseKey, release } from '../../../../../own-machine/scripts/release.ts'
import type { Machine } from '@nexgile/platform-client'
import { contractSpec } from '../../runners/provider-contract.ts'
import type { OwnMachineRunnerProvider } from '../../runners/providers/own-machines.ts'
import { machinesWorld, until, type MachinesWorld } from './machines-world.ts'
import { docker, heard, Program, REAL_IMAGE, STUB_IMAGE, stubImage } from './real-program.ts'

setDefaultTimeout(180_000)

const ARCHITECTURE = process.arch === 'arm64' ? 'arm64' : 'x64'
const NAME = `nexgile-machine-linux-${ARCHITECTURE}`
const { publicKey, privateKey } = newReleaseKey()
const work = mkdtempSync('/tmp/nxm-update-')
const served = join(work, 'served')
const packed = (version: string) => join(work, `packed-${version}`)

const skipReason: Promise<string | null> = (async () => {
  const without = await stubImage()
  if (without) return without
  mkdirSync(served)
  await Promise.all(['1.0.0', '1.1.0', '1.3.0'].map((version) => compile(null, packed(version), version)))
  // says which version it is, and does no work
  writeFileSync(packed('1.2.0'), '#!/bin/sh\n[ "$1" = version ] && echo 1.2.0 && exit 0\nexit 3\n', { mode: 0o755 })
  return null
})()

let world: MachinesWorld | null = null
const programs: Program[] = []

/** From now on the platform serves this version. */
async function serve(version: string, image: string, options: { privateKey?: string } = {}): Promise<void> {
  copyFileSync(packed(version), join(served, NAME))
  await release({ dir: served, version, privateKey: options.privateKey ?? privateKey, images: { [ARCHITECTURE]: image } })
  readAgain()
}
/** A minute passes for the platform, which looks into its folder once a minute. */
function readAgain(): void {
  world!.w.clock.now = Date.now()
  Object.assign(world!.copies[0]!.machines.releases, { readAt: Number.NEGATIVE_INFINITY })
}

async function machine(settings: object = {}): Promise<{ m: MachinesWorld; program: Program }> {
  if (!world) {
    world = await machinesWorld('update')
    // the folder that it was configured with is another one in each run
    Object.assign((world.copies[0]!.machines.releases as unknown as { o: { dir: string | null } }).o, { dir: served })
  }
  world.w.clock.now = Date.now()
  const program = new Program(world.network.url, { updates: { automatic: false, releaseKeys: [publicKey] }, ...settings }, [packed('1.0.0')])
  programs.push(program)
  return { m: world, program }
}
const isSkipped = async (): Promise<boolean> => {
  const why = await skipReason
  if (why) console.warn(`update.integration.ts is skipped: ${why}`)
  return why !== null
}
const failures = async (m: MachinesWorld, machineId: string) =>
  ((await m.w.t.admin`select details from audit_events where action = 'machine.update_failed' and target_id = ${machineId} order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>).map((e) => e.details)
/** The page's word about the machine, once `is` says yes. Asked as seldom as a page does: there is a limit for requests. */
const shows = (m: MachinesWorld, program: Program, what: string, is: (machine: Machine) => boolean): Promise<Machine> =>
  heard(program, until(async () => {
    const shown = await m.shown(program.machineId)
    return is(shown) ? shown : Bun.sleep(250).then(() => null)
  }, 60_000, what))

afterAll(async () => {
  for (const program of programs) {
    await program.stop()
    const removed = await program.run('remove', '--yes')
    if (removed.code !== 0) console.log(removed.text)
    rmSync(program.folder, { recursive: true, force: true })
  }
  await world?.close()
  rmSync(work, { recursive: true, force: true })
})

describe('a new version', () => {
  let m: MachinesWorld
  let program: Program
  let provider: OwnMachineRunnerProvider
  let ref = ''
  const began = async () => JSON.parse((await docker('container', 'inspect', ref)).stdout)[0].State.StartedAt
  const answers = async () => {
    const endpoint = (await provider.status(ref).catch(() => null))?.endpoint
    return endpoint != null && (await fetch(endpoint.healthUrl, { signal: AbortSignal.timeout(3_000) }).then((r) => r.status, () => 0)) === 200
  }
  const shown = (version: string, update: string, problem: string | null = null) =>
    shows(m, program, `version ${version}, ${update} ${problem}`, (now) => now.version === version && now.state === 'works' && now.update?.state === update && now.update.problem === problem)

  test('takes over while a workspace goes on, and stays when the installed one starts again', async () => {
    if (await isSkipped()) return
    ;({ m, program } = await machine({ image: STUB_IMAGE }))
    await program.join(m)
    expect((await m.shown(program.machineId)).version).toBe('1.0.0')
    provider = m.copies[0]!.machines.runners.providerFor({ orgId: m.ctx.orgA.id, machineId: program.machineId })
    const image = (await docker('image', 'inspect', '--format', '{{.Id}}', STUB_IMAGE)).stdout.trim()
    const spec = contractSpec(image, { orgId: m.ctx.orgA.id, workspaceId: Bun.randomUUIDv7() })
    await provider.ensureVolume(spec)
    ref = (await provider.create(spec)).providerRef
    await provider.start(ref)
    await until(answers, 60_000, 'the runner answers')
    const before = await began()

    await serve('1.1.0', `registry.test/runner@sha256:${'a'.repeat(64)}`)
    const said = await program.run('update')
    expect([said.code, said.text]).toEqual([0, expect.stringContaining('1.1.0')])
    await shown('1.1.0', 'off')
    await until(answers, 20_000, 'the runner is reached through the new version')
    expect(await began()).toBe(before)
    // on trial until it was connected for twenty seconds
    await heard(program, until(() => program.lines.some((l) => l.event === 'program.good' && l.version === '1.1.0'), 40_000, 'the new version proves itself'))
    await program.stop()
    program.start()
    await shown('1.1.0', 'off')
    expect(await began()).toBe(before)
  })

  test('that does not start makes way for the one before, by itself; the page and the audit log say so', async () => {
    if (await isSkipped()) return
    await serve('1.2.0', `registry.test/runner@sha256:${'b'.repeat(64)}`)
    const said = await program.run('update')
    expect([said.code, said.text]).toEqual([1, expect.stringContaining('Version 1.2.0 was not taken')])
    expect((await shown('1.1.0', 'went_back', 'not_started')).update!.version).toBe('1.2.0')
    await until(answers, 20_000, 'the runner is reached')
    expect(await failures(m, program.machineId)).toEqual([expect.objectContaining({ version: '1.2.0', stays: '1.1.0', reason: 'did_not_start' })])
    expect((await program.run('status')).text).toContain('1.2.0')
  })

  test('that somebody else signed, that was changed on the way, or that is older is not taken', async () => {
    if (await isSkipped()) return
    const image = `registry.test/runner@sha256:${'c'.repeat(64)}`
    const before = await began()
    await serve('1.3.0', image, { privateKey: newReleaseKey().privateKey })
    await program.run('update')
    expect((await shown('1.1.0', 'went_back', 'signature')).update!.version).toBeNull()
    expect((await failures(m, program.machineId)).at(-1)).toMatchObject({ stays: '1.1.0', reason: 'signature' })

    // the right signature, and another file of the same size
    await serve('1.3.0', image)
    const file = readFileSync(join(served, NAME))
    file[file.length - 100]! ^= 1
    writeFileSync(join(served, NAME), file)
    await program.run('update')
    await shows(m, program, 'the changed file is refused', ({ update }) => update?.state === 'went_back' && update.version === '1.3.0' && update.problem === 'signature')

    await serve('1.0.0', image)
    await program.run('update')
    expect((await m.shown(program.machineId)).version).toBe('1.1.0')
    // the text of a release that was changed is no release of ours either
    await serve('1.3.0', image)
    appendFileSync(join(served, 'release.json'), ' ')
    readAgain()
    await program.run('update')
    expect((await m.shown(program.machineId)).version).toBe('1.1.0')
    await until(answers, 20_000, 'the runner is still reached') // one question alone may take too long on a busy computer
    expect(await began()).toBe(before)

    await serve('1.3.0', image)
    await program.run('update')
    await shown('1.3.0', 'off')
    await until(answers, 20_000, 'the runner is reached')
    expect(await began()).toBe(before)
  })
})

describe('the image of the workspaces', () => {
  const small = 'nexgile/own-machine-small:dev'
  const useless = 'nexgile/own-machine-useless:dev'
  test('comes with the version as a file, is tried, and one that does not work changes nothing', async () => {
    if (await isSkipped()) return
    // what the trial needs of the real image, so that a file of it is made and loaded in a second
    const context = mkdtempSync('/tmp/nxm-image-')
    writeFileSync(join(context, 'Dockerfile'), `FROM ${REAL_IMAGE} AS real
USER 0
RUN mkdir -p /small/usr/bin /small/proc /small/dev /small/tmp && cd /small && ln -s usr/bin bin && for f in bwrap dash sh uname true; do cp -a /usr/bin/$f usr/bin/; done; ldd /usr/bin/bwrap | grep -o '/[^ ]*' | while read -r l; do mkdir -p "/small$(dirname $l)" && cp -L $l "/small$l"; done
FROM scratch
COPY --from=real /small /
ENV PATH=/usr/bin
LABEL test=1
`)
    writeFileSync(join(context, 'Useless'), `FROM ${small}\nLABEL test=2\nCOPY Useless /usr/bin/bwrap\n`)
    try {
      for (const [file, name] of [['Dockerfile', small], ['Useless', useless]] as const) {
        const built = await docker('build', '--pull=false', '-t', name, '-f', join(context, file), context)
        expect([name, built.code, built.code === 0 ? '' : built.stderr]).toEqual([name, 0, ''])
      }
      const { m, program } = await machine()
      await serve('1.0.0', small)
      const id = (await docker('image', 'inspect', '--format', '{{.Id}}', small)).stdout.trim()
      // as on a machine that never had it
      await docker('image', 'rm', small)
      await program.join(m)
      await heard(program, until(async () => (await program.status()).includes('✓ The image of the workspaces is ready'), 60_000, 'the first image'))
      expect(program.lines.find((l) => l.event === 'image.ready')?.image).toBe(id)

      await serve('1.1.0', useless)
      await program.run('update')
      const said = await shows(m, program, 'it says that the image is of no use', (now) => now.update?.state === 'went_back')
      expect([said.version, said.update!.version, said.update!.problem]).toEqual(['1.0.0', '1.1.0', 'not_started'])
      expect(await program.status()).toContain('✓ The image of the workspaces is ready')
    } finally {
      rmSync(context, { recursive: true })
      await docker('image', 'rm', '-f', small, useless)
    }
  })
})
