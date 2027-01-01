/**
 * Boxes from a Docker Engine (API 1.44, https://docs.docker.com/reference/api/engine/version/v1.44/), with the runtime of gVisor when it has
 * one (https://gvisor.dev/docs/user_guide/quick_start/docker/), and else as containers without rights.
 *
 * Whoever reaches a Docker Engine is an administrator of its machine. So only the service of the boxes speaks to it, and never the Runtime.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { connect, isIPv6, type Socket } from 'node:net'
import { type BoxMaker, BOX_USER, GVISOR_THREADS, type MadeFor, type MakerOptions, memoryOf, NoBox, type OpenBox, OWN_PROCESSES, SHARED, TEMPORARY } from './maker.ts'
import { SECCOMP, SECCOMP_OF_WORKBENCH } from './seccomp.ts'
import type { BoxWay } from '../contracts/index.ts'

const API = '/v1.44'
const LABEL = 'nexgile.agent-box'
/** The engine answers at once, unless it is broken or loads an image. */
const ANSWER_MS = 30_000
const LOAD_MS = 600_000

export interface DockerOptions extends MakerOptions {
  /** `unix:///var/run/docker.sock`, or `http://127.0.0.1:2375` of an engine that only this service reaches. */
  address: string
  /** The name that the engine knows gVisor by, `runsc`. Null: there is none, and boxes are containers without rights. */
  gvisor: string | null
}

export class DockerBoxes implements BoxMaker {
  readonly way: BoxWay
  private readonly place: { path: string } | { host: string; port: number }

  constructor(private readonly options: DockerOptions) {
    this.way = options.gvisor === null ? 'container' : 'gvisor'
    const url = new URL(options.address)
    this.place = url.protocol === 'unix:' ? { path: url.pathname } : { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 2375) }
  }

  async check(signal: AbortSignal): Promise<void> {
    const { gvisor, image: usual, images = [] } = this.options
    const { Runtimes: runtimes, OSType: system } = (await this.ask('GET', '/info', { signal })) as { Runtimes?: Record<string, unknown>; OSType?: string }
    if (system !== 'linux') throw new NoBox('This Docker Engine has no Linux containers.')
    if (gvisor !== null && !Object.hasOwn(runtimes ?? {}, gvisor)) throw new NoBox(`Docker has no runtime ${JSON.stringify(gvisor)}. Install gVisor, or name another one.`)
    for (const image of new Set([usual, ...images])) {
      if (await this.hasImage(image, signal)) continue
      // `fromImage` takes a digest too. The answer is a list of steps, and the last one says when it failed
      const from = encodeURIComponent(image)
      await this.ask('POST', `/images/create?fromImage=${from}`, { signal, waitMs: LOAD_MS }).catch(() => {})
      if (!(await this.hasImage(image, signal))) throw new NoBox(`The image of the box is not there and cannot be loaded: ${image}`)
    }
  }

  async clear(signal: AbortSignal): Promise<number> {
    const filters = encodeURIComponent(JSON.stringify({ label: [`${LABEL}=${this.options.installation}`] }))
    const left = (await this.ask('GET', `/containers/json?all=true&filters=${filters}`, { signal })) as Array<{ Id: string }>
    await Promise.all(left.map(({ Id }) => this.delete(Id)))
    return left.length
  }

  async make(signal: AbortSignal, made?: MadeFor): Promise<OpenBox> {
    signal.throwIfAborted()
    // Who asked may go away in the middle of it. Docker makes it all the same, and only its answer says which one has to be taken away
    const { Id: id } = (await this.ask('POST', '/containers/create', { body: this.container(made) })) as { Id: string }
    try {
      signal.throwIfAborted()
      const line = await this.attach(id, signal)
      await this.ask('POST', `/containers/${id}/start`, { signal })
      return { name: id.slice(0, 12), output: line.output, write: line.write, remove: () => this.remove(id, line) }
    } catch (error) {
      await this.delete(id)
      throw error
    }
  }

  /** What Docker is told about a box. Each line takes something away from the program in it. */
  private container(made?: MadeFor): object {
    const options = { ...this.options, ...made }
    const { image, installation, limits, processors, gvisor, temporary = TEMPORARY, startsFiles } = options
    const memory = memoryOf(options)
    const mine = `uid=${BOX_USER},gid=${BOX_USER},mode=0700,nosuid,nodev`
    const starts = startsFiles ? 'exec' : 'noexec'
    return {
      Image: image,
      User: `${BOX_USER}:${BOX_USER}`,
      Hostname: 'box',
      Labels: { [LABEL]: installation },
      AttachStdin: true, AttachStdout: true, AttachStderr: true, OpenStdin: true, StdinOnce: true, Tty: false,
      Healthcheck: { Test: ['NONE'] },
      HostConfig: {
        ...(gvisor === null ? {} : { Runtime: gvisor }),
        NetworkMode: 'none',
        ReadonlyRootfs: true,
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges:true', `seccomp=${JSON.stringify(startsFiles && gvisor !== null ? SECCOMP_OF_WORKBENCH : SECCOMP)}`],
        Privileged: false,
        // a program that is written to the folder does not start, but in a workbench
        Tmpfs: { '/work': `size=${limits.disk},${starts},${mine}`, '/tmp': `size=${temporary},${starts},${mine}`, '/run/box': `size=2m,noexec,${mine}` },
        Memory: memory, MemorySwap: memory,
        NanoCpus: Math.round(processors * 1e9),
        // a quarter of what other containers have: when all processors of the machine have work, the Runtime and its database go first
        CpuShares: 256,
        PidsLimit: limits.processes + (gvisor === null ? OWN_PROCESSES : GVISOR_THREADS),
        Ulimits: [{ Name: 'core', Soft: 0, Hard: 0 }, { Name: 'nofile', Soft: startsFiles ? 4096 : 1024, Hard: startsFiles ? 4096 : 1024 }],
        ...(startsFiles ? { IpcMode: 'private', ShmSize: SHARED } : { IpcMode: 'none' }),
        CgroupnsMode: 'private',
        // when the machine has no memory left, a box goes before anything else
        OomScoreAdj: 1000,
        // what a program prints goes to whoever asked, and into no file of the machine
        LogConfig: { Type: 'none' },
        RestartPolicy: { Name: 'no' },
      },
    }
  }

  private async remove(id: string, line: Line): Promise<{ outOfMemory: boolean }> {
    line.end()
    const { State: state } = ((await this.ask('GET', `/containers/${id}/json`).catch(() => null)) ?? {}) as { State?: { OOMKilled?: boolean } }
    await this.delete(id)
    return { outOfMemory: state?.OOMKilled === true }
  }

  /** Again and again: a box that stays has the memory of the next one. */
  private async delete(id: string): Promise<void> {
    for (let again = 0; again < 5; again++) {
      const isGone = await this.ask('DELETE', `/containers/${id}?force=true&v=true`).then(() => true, (error: unknown) => error instanceof EngineError && error.status === 404)
      if (isGone) return
      await Bun.sleep(200 * 2 ** again)
    }
  }

  private async hasImage(image: string, signal: AbortSignal): Promise<boolean> {
    return this.ask('GET', `/images/${encodeURIComponent(image)}/json`, { signal }).then(() => true, (error: unknown) => {
      if (error instanceof EngineError && error.status === 404) return false
      throw error
    })
  }

  private async ask(method: string, path: string, { body, signal, waitMs = ANSWER_MS }: { body?: object; signal?: AbortSignal; waitMs?: number } = {}): Promise<unknown> {
    const time = AbortSignal.timeout(waitMs)
    let response: Response
    let text: string
    try {
      response = await fetch('path' in this.place ? `http://docker${API}${path}` : `http://${isIPv6(this.place.host) ? `[${this.place.host}]` : this.place.host}:${this.place.port}${API}${path}`, {
        method,
        signal: signal ? AbortSignal.any([signal, time]) : time,
        // the engine is on this machine, whatever proxy the company has: `false` is the one word with which Bun asks none
        ...('path' in this.place && { unix: this.place.path }),
        proxy: false,
        ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
      } as RequestInit)
      text = await response.text()
    } catch (error) {
      signal?.throwIfAborted()
      throw new NoBox(`Docker does not answer at ${this.options.address} (${(error as { code?: string }).code ?? (error as Error).name}).`)
    }
    if (!response.ok) throw new EngineError(response.status, text)
    return text.startsWith('{') || text.startsWith('[') ? lastJson(text) : null
  }

  /** The line to the standard input and output of a container. The engine turns the request into a plain stream (`101 UPGRADED`). */
  private async attach(id: string, signal: AbortSignal): Promise<Line> {
    const socket = connect(this.place as { path: string })
    // it says why it ended with its end
    socket.on('error', () => {})
    const line = new Line(socket)
    const stop = () => line.end()
    const time = setTimeout(stop, ANSWER_MS)
    signal.addEventListener('abort', stop, { once: true })
    try {
      await line.write(Buffer.from(`POST ${API}/containers/${id}/attach?stream=1&stdin=1&stdout=1&stderr=1 HTTP/1.1\r\nHost: docker\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Length: 0\r\n\r\n`))
      if (await line.isUpgraded()) return line
      line.end()
      throw new NoBox('Docker gives no line to a new box.')
    } finally {
      clearTimeout(time)
      signal.removeEventListener('abort', stop)
    }
  }
}

/** The engine's own words stay in it: they can hold paths of the machine. */
class EngineError extends NoBox {
  constructor(readonly status: number, text: string) {
    let message = ''
    try {
      message = String((JSON.parse(text) as { message?: unknown }).message ?? '')
    } catch {
      // it said nothing that can be read
    }
    super(/no space left on device/i.test(message) ? 'The disk of Docker is full, so it makes no new box.' : `Docker refused it (${status}): ${startOf(message, 300)}`)
  }
}

/** The list of steps of a long answer has one JSON on each line. */
function lastJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const HEAD = 8
const STANDARD_OUTPUT = 1
/** More than one frame of a box. The engine sends pieces of 32 KB. */
const MOST_PIECE = 16 * 1024 * 1024

/** The stream of a container: pieces of its standard output and of its errors, each with a head of eight bytes. */
class Line {
  readonly output: AsyncIterable<Uint8Array>
  private kept: Buffer = Buffer.alloc(0)

  constructor(private readonly socket: Socket) {
    this.output = this.pieces()
  }

  /** Reads the answer to the request. What comes after it belongs to the container. */
  async isUpgraded(): Promise<boolean> {
    for (;;) {
      const end = this.kept.indexOf('\r\n\r\n')
      if (end >= 0) {
        const isLine = /^HTTP\/1\.1 (?:101|200) /.test(this.kept.subarray(0, 20).toString('latin1'))
        this.kept = this.kept.subarray(end + 4)
        return isLine
      }
      if (!(await this.more()) || this.kept.byteLength > MOST_PIECE) return false
    }
  }

  readonly write = async (bytes: Uint8Array): Promise<void> => {
    if (this.socket.destroyed || this.socket.write(bytes)) return
    await new Promise<void>((resolve) => {
      const go = () => {
        this.socket.off('drain', go).off('close', go)
        resolve()
      }
      this.socket.once('drain', go).once('close', go)
    })
  }

  end(): void {
    this.socket.destroy()
  }

  private async *pieces(): AsyncGenerator<Uint8Array> {
    try {
      for (;;) {
        while (this.kept.byteLength >= HEAD) {
          const size = this.kept.readUInt32BE(4)
          if (size > MOST_PIECE) return
          if (this.kept.byteLength < HEAD + size) break
          const of = this.kept[0]
          const piece = this.kept.subarray(HEAD, HEAD + size)
          this.kept = this.kept.subarray(HEAD + size)
          // what the first program says as an error is a mistake of ours, and nobody reads it
          if (of === STANDARD_OUTPUT) yield piece
        }
        if (!(await this.more())) return
      }
    } finally {
      this.end()
    }
  }

  /** Waits for the next bytes. False: there are no more. */
  private async more(): Promise<boolean> {
    for (;;) {
      const piece = this.socket.read() as Buffer | null
      if (piece !== null) {
        this.kept = this.kept.byteLength === 0 ? piece : Buffer.concat([this.kept, piece])
        return true
      }
      if (this.socket.destroyed || this.socket.readableEnded) return false
      await new Promise<void>((resolve) => {
        const go = () => {
          this.socket.off('readable', go).off('end', go).off('close', go)
          resolve()
        }
        this.socket.once('readable', go).once('end', go).once('close', go)
      })
    }
  }
}
