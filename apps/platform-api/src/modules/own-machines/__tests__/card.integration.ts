/**
 * MCH-10 (#2335): a graphics card in a workspace on a machine of the organisation, with the program itself, real containers of the runner image and Docker's own way to
 * pass devices on (CDI). The cards are made up (apps/own-machine/test/made-up-card.ts). What they are asked runs in the sandbox of the runner in the container, as a command
 * of a person does.
 *
 * Which workspace gets which card, without Docker: apps/own-machine/test/graphics.test.ts. Who is offered one: ./graphics.integration.ts.
 *
 * Skipped with a printed reason without Docker or without the image, as ./program.integration.ts, and with a Docker that knows no such devices (before 28.3).
 */
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { CARD_ANSWERS, CARD_GROUP, CARD_KIND, CARD_PROGRAM, CARD_SAYS, MadeUpCards } from '../../../../../own-machine/test/made-up-card.ts'
import { contractSpec } from '../../runners/provider-contract.ts'
import type { OwnMachineRunnerProvider } from '../../runners/providers/own-machines.ts'
import { volumeSpec } from '../../runners/provider.ts'
import { machinesWorld, until, type MachinesWorld } from './machines-world.ts'
import { docker, heard, Program, REAL_IMAGE, STUB_IMAGE, stubImage, withoutDocker } from './real-program.ts'

setDefaultTimeout(240_000)

interface Real {
  m: MachinesWorld
  program: Program
  provider: OwnMachineRunnerProvider
}
const cards = new MadeUpCards(REAL_IMAGE)
let made: Real | null = null
const skipReason = stubImage().then((without) => without ?? cards.make())

async function real(): Promise<Real | null> {
  const skip = await skipReason
  if (skip) {
    console.log(`skipped: ${skip}`)
    return null
  }
  if (made) return made
  const m = await machinesWorld('card')
  const program = new Program(m.network.url, {
    image: STUB_IMAGE,
    graphics: {
      devices: [
        { device: `${CARD_KIND}=open`, name: 'Card for tests', memoryGiB: 24 },
        { device: `${CARD_KIND}=group`, name: 'Card of a group' },
        ...['root', 'broken', 'unknown'].map((name) => `${CARD_KIND}=${name}`),
      ],
      libraries: { image: cards.librariesImage, folder: cards.librariesFolder },
    },
  })
  await program.join(m)
  const provider = m.copies[0]!.machines.runners.providerFor({ orgId: m.ctx.orgA.id, machineId: program.machineId })
  made = { m, program, provider }
  return made
}

afterAll(async () => {
  if (made) {
    await made.program.stop()
    await made.program.run('remove', '--yes')
    rmSync(made.program.folder, { recursive: true, force: true })
    await made.m.close()
  }
  if (!(await skipReason)) expect((await docker('volume', 'ls', '--quiet', '--filter', 'label=nexgile.graphics-libraries')).stdout.trim()).toBe('')
  if (!(await withoutDocker())) await cards.remove()
})

const specOf = async (r: Real) => ({
  ...contractSpec((await docker('image', 'inspect', '--format', '{{.Id}}', STUB_IMAGE)).stdout.trim(), { orgId: r.m.ctx.orgA.id, workspaceId: Bun.randomUUIDv7() }),
  resourceClass: 'gpu' as const,
  volume: volumeSpec('gpu'),
})
async function start(r: Real) {
  const spec = await specOf(r)
  spec.env = { ...spec.env, NEXGILE_GRAPHICS_CARD: '1' }
  await r.provider.ensureVolume(spec)
  const { providerRef: ref } = await r.provider.create(spec)
  await r.provider.start(ref)
  await until(async () => (await docker('container', 'inspect', '--format', '{{.State.Running}}', ref)).stdout.trim() === 'true', 60_000, 'its container runs')
  return { ref }
}
const devicesIn = async (ref: string) => (await docker('container', 'exec', ref, 'sh', '-c', 'cd /dev && ls -d nvidia*')).stdout.trim().split('\n').sort()

/** What the runner does before its first command (`prepareCard`), and then commands in its sandbox: one of a person, one of a chat that is kept apart. */
const IN_THE_RUNNER = `
import { prepareCard } from '/app/apps/cloud-runner/src/graphics.ts'
import { SessionSandbox } from '/app/packages/shared/src/sandbox/session-sandbox.ts'
import { normalizeSandboxSettings } from '/app/packages/shared/src/sandbox/settings.ts'
import { mkdirSync } from 'node:fs'
const card = prepareCard(process.env)
const home = '/tmp/card-home'
mkdirSync(home + '/config', { recursive: true })
const run = async (command, more) => {
  const sandbox = new SessionSandbox({ sessionId: 'card', loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'blocked' }), homeDir: home, configDir: home + '/config', gitOf: () => null, systems: null, ...more })
  try {
    const { file, args, env } = await sandbox.wrapSpawn('bash', ['-c', command], home)
    const ran = Bun.spawnSync([file, ...args], { env: { PATH: process.env.PATH, HOME: home, ...env }, stderr: 'pipe' })
    return (ran.stdout.toString() + ran.stderr.toString()).trim()
  } finally {
    await sandbox.dispose()
  }
}
const ask = 'cd /dev; ls -d nvidia*; cardtest-smi; ${CARD_PROGRAM.replaceAll("'", "\\'")}; for d in /dev/nvidia*; do : <> "$d" && echo "opened $d"; done; touch /opt/graphics/x'
console.log(JSON.stringify({ card, person: await run(ask, { workspaceRootPath: home }), apart: await run('ls -d /dev/nvidia* 2>/dev/null; cardtest-smi', {}) }))
`

test('the page of the machine says of each card whether workspaces get it, and what is in the way', async () => {
  const r = await real()
  if (!r) return
  const shown = await heard(r.program, until(async () => {
    const { graphicsCards } = (await r.m.shown(r.program.machineId)).facts!
    return graphicsCards.filter((c) => c.problem === null).length === 2 ? graphicsCards : null
  }, 60_000, 'two cards are ready', 500))
  expect(shown.map((c) => [c.name, c.memoryMiB])).toEqual([['Card for tests', 24_576], ['Card of a group', 0], ...Array.from({ length: 3 }, () => ['nexgile.test graphics card', 0] as [string, number])])
  expect(shown.map((c) => c.problem)).toEqual([
    null,
    null,
    'Only root of this machine may open /dev/nvidia2. Give it to a group, or to everybody.',
    expect.stringMatching(/^A container with it does not start: .*nexgile-is-not-there/),
    `Docker does not know "${CARD_KIND}=unknown". See with "docker info" which devices it has.`,
  ])
  const status = await r.program.status()
  expect(status).toContain('Card for tests')
  expect(status).toContain('Only root of this machine may open /dev/nvidia2')
  const check = await r.program.run('check')
  expect(check.text).toContain('Card of a group')
  expect(check.text).toContain('nexgile-is-not-there')
})

test('each workspace has one for itself, its commands find the driver, and one that is kept apart finds nothing', async () => {
  const r = await real()
  if (!r) return
  const [first, second] = [await start(r), await start(r)]
  expect([await devicesIn(first.ref), await devicesIn(second.ref)]).toEqual([['nvidia0', 'nvidiactl'], ['nvidia1', 'nvidiactl']])
  const [seen] = JSON.parse((await docker('container', 'inspect', second.ref)).stdout)
  expect(seen.HostConfig).toMatchObject({ Privileged: false, ReadonlyRootfs: true, CapDrop: ['ALL'], GroupAdd: [String(CARD_GROUP)] })
  // there is no third one that is ready
  const third = await specOf(r)
  await r.provider.ensureVolume(third)
  expect(await r.provider.create(third).then(() => 'made', (err: Error) => err.message)).toContain('every graphics card of this machine has a workspace')

  for (const [{ ref }, device] of [[first, 'nvidia0'], [second, 'nvidia1']] as const) {
    const ran = await docker('container', 'exec', ref, 'sh', '-c', 'cat > /tmp/ask.ts <<"EOF"\n' + IN_THE_RUNNER + '\nEOF\nexec bun /tmp/ask.ts')
    const { card, person, apart } = JSON.parse(ran.stdout.trim().split('\n').at(-1) || JSON.stringify({ person: ran.stderr }))
    expect(card).toEqual({ devices: [`/dev/${device}`, '/dev/nvidiactl'], files: 2 })
    // the driver's program, its library by the name that programs ask for, and the one of the image with libraries
    expect(person.split('\n')).toEqual([device, 'nvidiactl', CARD_SAYS, CARD_ANSWERS, `opened /dev/${device}`, 'opened /dev/nvidiactl', expect.stringContaining('Read-only file system')])
    expect(apart).not.toContain('nvidia')
    expect(apart).not.toContain(CARD_SAYS)
  }

  // its card is free for the next as soon as it ended, also for a program that begins anew
  await r.provider.stop(first.ref, { graceSeconds: 1 })
  await r.program.stop()
  r.program.start()
  const { providerRef } = await heard(r.program, until(() => r.provider.create(third).catch(() => null), 60_000, 'the third one gets the card of the first', 500))
  await r.provider.start(providerRef)
  expect(await devicesIn(providerRef)).toEqual(['nvidia0', 'nvidiactl'])
  expect(await r.provider.start(first.ref).then(() => 'started', (err: Error) => err.message)).toContain('has another one now')
})
