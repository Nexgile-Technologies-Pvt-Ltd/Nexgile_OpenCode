/**
 * ClamAV over its own protocol: `INSTREAM`, so the program and the Runtime need no folder that both see.
 * https://docs.clamav.net/manual/Usage/ClamdProtocol.html
 */
import { type Address, askOver, PATIENCE, type Patience, saidPlainly } from './line.ts'
import { type Finding, type ScannedFile, ScannerAway, type VirusScanner } from './types.ts'

const MOST_OF_A_REPLY = 10_000
const words = (text: string): Uint8Array => new TextEncoder().encode(text)
const lengthOf = (size: number): Uint8Array => {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, size)
  return bytes
}

/** The answer ends with a zero byte, because the command begins with a `z`. */
function reply(): (piece: Uint8Array) => string | null {
  let all = ''
  return (piece) => {
    all += Buffer.from(piece).toString('latin1')
    const end = all.indexOf('\0')
    if (end >= 0) return all.slice(0, end)
    if (all.length > MOST_OF_A_REPLY) throw new ScannerAway('It says something that is no answer of ClamAV.')
    return null
  }
}

export class Clamd implements VirusScanner {

  constructor(private readonly address: Address, private readonly patience: Patience = PATIENCE, readonly name = 'ClamAV') {}

  async look({ bytes }: ScannedFile, signal?: AbortSignal): Promise<Finding> {
    async function* question(): AsyncGenerator<Uint8Array> {
      yield words('zINSTREAM\0')
      for await (const piece of bytes) {
        if (piece.length === 0) continue
        yield lengthOf(piece.length)
        yield piece
      }
      yield lengthOf(0)
    }
    const { answer: said } = await askOver(this.address, question(), reply(), this.patience, signal)
    if (said === 'stream: OK') return { kind: 'clean' }
    const virus = /^stream: (.+) FOUND$/s.exec(said)?.[1]
    // with "AlertExceedsMax" it says so about a file of which it has not seen everything. That is no virus, and no clean file either
    if (virus !== undefined && /^Heuristics\.Limits\.Exceeded/.test(virus)) return { kind: 'refused', reason: `ClamAV has not looked at all of this file (${saidPlainly(virus)}). "MaxFileSize", "MaxScanSize" and "MaxScanTime" in clamd.conf say how much it looks at.` }
    if (virus !== undefined) return { kind: 'found', virus: saidPlainly(virus) }
    if (/INSTREAM size limit exceeded/i.test(said)) return { kind: 'refused', reason: 'The file is larger than ClamAV takes. "StreamMaxLength" in clamd.conf says how much that is.' }
    throw new ScannerAway(`It answered: ${saidPlainly(said)}`)
  }

  async check(signal?: AbortSignal): Promise<void> {
    async function* question(): AsyncGenerator<Uint8Array> {
      yield words('zPING\0')
    }
    const { answer: said } = await askOver(this.address, question(), reply(), this.patience, signal)
    if (said !== 'PONG') throw new ScannerAway(`It answered: ${saidPlainly(said)}`)
  }
}
