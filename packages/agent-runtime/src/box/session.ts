/** One box from its first word to its last: the call goes in, and what comes out is believed only as far as it can be counted. */
import { z } from 'zod'
import { BadFrame, fileFrames, frameOf, FrameReader } from './frames.ts'
import { NoBox, type OpenBox } from './maker.ts'
import { whyNoName } from './names.ts'
import { SiteLines, type SitesOptions } from './sites.ts'
import { BOX_LIMITS, type BoxCall, type BoxFile, type BoxLimit, BROWSER, COMPUTER, WORKBENCH } from '../contracts/index.ts'

const Line = z.int().min(1)
const Said = z.discriminatedUnion('is', [
  z.object({ is: z.literal('ready'), network: z.enum(['closed', 'open']).optional() }),
  z.object({ is: z.literal('begun') }),
  z.object({ is: z.literal('output'), of: z.enum(['out', 'err']) }),
  z.object({ is: z.literal('file'), name: z.string() }),
  z.object({ is: z.literal('ended'), code: z.int().min(0).max(255).nullable(), signal: z.int().min(1).max(64).nullable(), broke: z.enum(BOX_LIMITS).nullable() }),
  z.object({ is: z.literal('site'), line: Line, host: z.string().max(300), port: z.int().min(0).max(65_535) }),
  z.object({ is: z.literal('site_data'), line: Line }),
  z.object({ is: z.literal('site_end'), line: Line }),
])
type Said = z.output<typeof Said>

/** So much longer than its limit a program may take before the box is ended from here: until then the box says itself what happened. */
export const GRACE_MS = 3_000

const ENDED = 'A new box ended before it began.'

export interface SessionEnd {
  /** Null: the box ended or said what no box says, and nobody knows what the program did. */
  end: { code: number | null; signal: number | null; broke: BoxLimit | null } | null
  output: string
  errors: string
  files: BoxFile[]
  begunAt: number | null
  endedAt: number
}

export class BoxSession {
  private readonly reader = new FrameReader()
  private readonly said: AsyncGenerator<{ said: Said; body: Uint8Array }>

  constructor(readonly box: OpenBox) {
    this.said = this.listen()
  }

  /**
   * Null: the first program of the box is there, and no program of a call is in it yet, so what it says of its network can be believed.
   * Else why the box gets no call.
   */
  async whyNotReady(): Promise<string | null> {
    try {
      // it is asked, because a cluster gives the line to a box that has begun already
      void this.box.write(frameOf({ do: 'hello' }))
      const first = (await this.said.next()).value?.said
      if (first?.is !== 'ready') return ENDED
      if (first.network === 'open') return 'The walls of the box have a hole. Its network was still open after 30 seconds: the network of this cluster does not keep the rules of pods (NetworkPolicy).'
      return this.box.hasNetwork && first.network !== 'closed' ? 'The box does not say whether its network is closed. Its image is older than this service: take the image of the same release.' : null
    } catch (error) {
      return error instanceof NoBox ? error.message : ENDED
    }
  }

  /** For the standard input of a program that stays open. */
  input(bytes: Uint8Array): void {
    for (const frame of fileFrames({ do: 'input' }, bytes)) void this.box.write(frame)
  }

  /** Runs the program. The caller takes the box away afterwards, and when it takes too long. `output`: gets what it prints at once, and nothing of it is kept. */
  async run(call: BoxCall, sites: SitesOptions & { authorities?: string }, now: () => number, output?: (piece: Uint8Array) => void): Promise<SessionEnd> {
    const { limits } = call
    const { authorities = '', ...ways } = sites
    // what is not encrypted, anybody on the way can change, and a browser does what stands on a page
    const lines = new SiteLines(call.sites, { ...((call.language === BROWSER || call.language === COMPUTER || call.language === WORKBENCH) && { ports: [443] }), ...ways }, (head, body) => this.box.write(frameOf(head, body)), call.never)
    const texts = { out: [] as Uint8Array[], err: [] as Uint8Array[] }
    const files = new Map<string, Uint8Array[]>()
    let room = limits.output
    let filesRoom = limits.disk
    let begunAt: number | null = null
    const ended = (end: SessionEnd['end']): SessionEnd => ({
      end, begunAt, endedAt: now(),
      output: textOf(texts.out), errors: textOf(texts.err),
      files: end === null || end.broke !== null ? [] : [...files].map(([name, pieces]) => ({ name, bytes: new Uint8Array(Buffer.concat(pieces)) })),
    })
    void this.send(call, authorities)
    try {
      for await (const { said, body } of this.said) {
        if (said.is === 'begun') begunAt ??= now()
        else if (said.is === 'output' && said.of === 'out' && output) output(body)
        else if (said.is === 'output') {
          room -= body.byteLength
          if (room < 0) return ended({ code: null, signal: null, broke: 'output' })
          texts[said.of].push(body)
        } else if (said.is === 'file') {
          filesRoom -= body.byteLength
          if (!files.has(said.name) && files.size >= limits.files) return ended({ code: null, signal: null, broke: 'files' })
          if (filesRoom < 0) return ended({ code: null, signal: null, broke: 'disk' })
          if (whyNoName(said.name) !== null) return ended(null)
          files.set(said.name, [...(files.get(said.name) ?? []), body])
        } else if (said.is === 'ended') return ended(said)
        // the program waits for its site, and other lines go on meanwhile
        else if (said.is === 'site') void lines.open(said.line, said.host, said.port)
        else if (said.is === 'site_data') lines.data(said.line, body)
        else if (said.is === 'site_end') lines.end(said.line)
      }
    } catch (error) {
      if (!(error instanceof BadFrame)) throw error
    } finally {
      lines.close()
    }
    return ended(null)
  }

  private async send({ files, program, language, limits, sites }: BoxCall, authorities: string): Promise<void> {
    if ((sites.length > 0 || language === WORKBENCH) && authorities !== '') await this.box.write(frameOf({ do: 'authorities' }, Buffer.from(authorities)))
    for (const { name, bytes } of files) for (const frame of fileFrames({ do: 'file', name }, bytes)) await this.box.write(frame)
    await this.box.write(frameOf({ do: 'run', language, limits, sites: sites.length > 0 || language === WORKBENCH }, Buffer.from(program)))
  }

  private async *listen(): AsyncGenerator<{ said: Said; body: Uint8Array }> {
    for await (const piece of this.box.output) {
      for (const { head, body } of this.reader.push(piece)) {
        const said = Said.safeParse(head)
        if (!said.success) throw new BadFrame('A box said what no box says.')
        yield { said: said.data, body }
      }
    }
  }
}

/** What a program prints is not always a text. What is none becomes signs that say so. */
const textOf = (pieces: Uint8Array[]): string => Buffer.concat(pieces).toString('utf8')
