/**
 * What runs in the made-up machines of E2B. Two ways:
 *
 * - `asProcesses`: no walls at all. The programs run as processes of this machine, so they are only those that stand in a test or an example. It answers as the
 *   first program of a box does (infra/agent-runtime/box/inside.py), and says that its trial found every way closed.
 * - `inContainers`: the real one, `outside.py` with `inside.py` behind it, in a container that has the rights of a whole machine. It needs Docker and the image
 *   of infra/agent-runtime/box/outside.Dockerfile.
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { BoxCall, BoxLimits } from '../../../packages/agent-runtime/src/contracts/boxes.ts'
import { FrameReader, fileFrames, frameOf } from '../../../packages/agent-runtime/src/box/frames.ts'
import { ProcessBoxes } from '../../../packages/agent-runtime/src/box/testing/without-box.ts'
import type { MachineSays, RunInMachine } from './e2b.ts'

const TRIED = ['example.com', '1.1.1.1', '169.254.169.254', '8.8.8.8 (DNS)', 'vsock', 'network interfaces'].map((what) => ({ about: 'network', what, refused: true }))
const MORE = ['/etc/shadow', '/etc', '/usr/local/lib', '/var/run/docker.sock', '/proc/1'].map((what) => ({ about: 'files', what, refused: true }))
/** What the trial from the inside says when every way is closed. */
export const CLOSED = JSON.stringify({ tried: [...TRIED, ...MORE, { about: 'secrets', what: 'environment', refused: true }, { about: 'rights', what: 'root', refused: true }], kernel: 'Linux version 6.1.158 (made up)' })

export interface AsProcesses {
  run: RunInMachine
  /** The programs, without the trials. */
  boxes: ProcessBoxes
  trials: number
  /** What the trial says, for a hole in the walls. */
  trial: string
  /** Why the walls cannot be made. */
  noWalls: string | null
}

/** `templates`: those with a sealed box in them. */
export function asProcesses(templates: readonly string[]): AsProcesses {
  const made: AsProcesses = {
    boxes: new ProcessBoxes(), trials: 0, trial: CLOSED, noWalls: null,
    run: ({ template, args }, says) => {
      if (!args.some((one) => one.endsWith('/outside.py'))) return null
      let isGone = false
      const late = (work: () => void) => void setTimeout(() => { if (!isGone) work() })
      if (!templates.includes(template)) late(() => (says.err("/usr/local/bin/python3: can't open file '/box/outside.py': [Errno 2] No such file or directory\n"), says.end(2)))
      else if (made.noWalls !== null) late(() => (says.err(`box: ${made.noWalls}\n`), says.end(78)))
      const isBox = templates.includes(template) && made.noWalls === null
      const reader = new FrameReader()
      const files = new Map<string, Buffer>()
      const say = (head: object, body: Uint8Array | string = '') => { if (!isGone) says.out(frameOf(head, Buffer.from(body as string))) }
      return {
        kill: () => (isGone = true),
        input: (bytes) => {
          if (!isBox) return
          for (const { head, body } of reader.push(bytes)) {
            if (head.do === 'hello') say({ is: 'ready' })
            else if (head.do === 'file') files.set(String(head.name), Buffer.concat([files.get(String(head.name)) ?? Buffer.alloc(0), body]))
            else if (head.do === 'run') void answer({ head, program: Buffer.from(body).toString(), files }, say, says)
          }
        },
      }
    },
  }
  const answer = async ({ head, program, files }: { head: { [name: string]: unknown }; program: string; files: Map<string, Buffer> }, say: (head: object, body?: Uint8Array | string) => void, says: MachineSays): Promise<void> => {
    say({ is: 'begun' })
    if (files.has('places.json')) {
      made.trials++
      say({ is: 'output', of: 'out' }, made.trial)
      say({ is: 'ended', code: 0, signal: null, broke: null })
      return says.end(0)
    }
    const call: BoxCall = { language: head.language as BoxCall['language'], program, files: [...files].map(([name, bytes]) => ({ name, bytes: new Uint8Array(bytes) })), sites: [], limits: head.limits as BoxLimits, writtenBy: 'people' }
    const end = await made.boxes.run(call)
    if (end.kind === 'lost' || end.kind === 'refused') return says.end(1)
    if (end.output !== '') for (const frame of fileFrames({ is: 'output', of: 'out' }, Buffer.from(end.output))) says.out(frame)
    if (end.errors !== '') for (const frame of fileFrames({ is: 'output', of: 'err' }, Buffer.from(end.errors))) says.out(frame)
    if (end.kind === 'ended') for (const { name, bytes } of end.files) for (const frame of fileFrames({ is: 'file', name }, bytes)) says.out(frame)
    say({ is: 'ended', code: end.kind === 'ended' ? end.code : null, signal: end.kind === 'ended' ? end.signal : null, broke: end.kind === 'broke_off' ? end.limit : null })
    says.end(0)
  }
  return made
}

/**
 * In a machine the kernel lets the first group of processes hold some and share out its memory to others. The first group of a container is not the first one of
 * the kernel, so with the newer kind of groups (GitHub's machines have it) that is refused while a process is in it. So the first one goes into a group of its own.
 */
const AS_A_MACHINE = 'if [ -f /sys/fs/cgroup/cgroup.controllers ]; then mkdir -p /sys/fs/cgroup/first && echo $$ > /sys/fs/cgroup/first/cgroup.procs; fi; exec "$@"'

/** `image`: with the programs of the template. */
export function inContainers(image: string): RunInMachine {
  return ({ command, args }, says) => {
    const name = `nexgile-made-up-machine-${randomUUID()}`
    const child = spawn('docker', ['run', '--rm', '-i', '--name', name, '--privileged', '--network', 'bridge', image, 'sh', '-c', AS_A_MACHINE, 'sh', command, ...args], { stdio: ['pipe', 'pipe', 'pipe'] })
    child.stdout.on('data', (piece: Buffer) => says.out(new Uint8Array(piece)))
    child.stderr.on('data', (piece: Buffer) => says.err(piece.toString('utf8')))
    child.stdin.on('error', () => {})
    child.on('close', (code) => says.end(code ?? 137))
    return { input: (bytes) => void child.stdin.write(bytes), kill: () => void spawn('docker', ['kill', name], { stdio: 'ignore' }) }
  }
}
