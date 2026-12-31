/**
 * A service of sealed boxes for the load (docs/agents/sealed-box.md#on-a-machine-with-docker), when nobody names one: the program of the Runtime with containers of
 * this machine. With gVisor when Docker has it, and else with containers without rights, which is enough for the programs of the load: they are our own.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { docker, freePort } from './container.ts'
import { until } from './installation.ts'

const REPO = resolve(import.meta.dir, '..', '..', '..')
const IMAGE = 'nexgile/agent-box:dev'

export interface OwnBoxes {
  address: string
  key: string
  close(): Promise<void>
}

/** `most`: how many boxes are at work at once. */
export async function openBoxes({ most = 20, log = () => {} }: { most?: number; log?: (line: string) => void } = {}): Promise<OwnBoxes> {
  if ((await docker('image', 'inspect', IMAGE)).status !== 0) {
    log('the image of the boxes is built')
    const { status, stderr } = await docker('build', '--quiet', '--file', join(REPO, 'infra/agent-runtime/box/Dockerfile'), '--tag', IMAGE, REPO)
    if (status !== 0) throw new Error(`${IMAGE} was not built: ${stderr.slice(-1_000)}`)
  }
  const hasGvisor = (await docker('info', '--format', '{{json .Runtimes}}')).stdout.includes('"runsc"')
  const [folder, port, key] = [mkdtempSync(join(tmpdir(), 'agents-boxes-')), await freePort(), crypto.randomUUID() + crypto.randomUUID()]
  writeFileSync(join(folder, 'key'), key, { mode: 0o600 })
  writeFileSync(
    join(folder, 'boxes.yaml'),
    `listen: 127.0.0.1:${port}
key: { file: ./key }
image: ${IMAGE}
docker: { gvisor: ${hasGvisor ? 'runsc' : 'false'} }
most: ${most}
name: agents-load-${port}
`,
  )
  const service = Bun.spawn(['bun', '--no-env-file', join(REPO, 'apps/agent-runtime/src/main.ts'), 'boxes', 'serve', '--settings', join(folder, 'boxes.yaml')], {
    cwd: folder, stdin: 'ignore', stdout: Bun.file(join(folder, 'boxes.log')), stderr: Bun.file(join(folder, 'boxes.err')), env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' },
  })
  const close = async (): Promise<void> => {
    service.kill()
    await service.exited
    rmSync(folder, { recursive: true, force: true })
  }
  const address = `http://127.0.0.1:${port}`
  let why: string | null = null
  try {
    await until('the service of the boxes', async () => {
      if (service.exitCode !== null) throw new Error(`The service of the boxes ended: ${(await Bun.file(join(folder, 'boxes.log')).text()).slice(-1_000)}${(await Bun.file(join(folder, 'boxes.err')).text()).slice(-1_000)}`)
      // it tries its walls first, and says which way its boxes have only when they hold
      const state = await fetch(`${address}/v1/state`, { headers: { authorization: `Bearer ${key}` } }).then((answer) => answer.json() as Promise<{ way: string | null; why: string | null }>, () => null)
      why = state?.why ?? why
      return state?.way ?? null
    }, 2 * 60_000).catch((err: Error) => {
      throw why === null ? err : new Error(`The service of the boxes runs no code: ${why}`)
    })
  } catch (err) {
    await close()
    throw err
  }
  log(`the boxes are ${hasGvisor ? 'sealed with gVisor' : 'containers without rights'}, ${most} at once`)
  return { address, key, close }
}
