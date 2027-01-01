/**
 * What a person reads in their own conversation in the place of the signs: what they have written themselves, and the kinds that the area shows
 * to people. Everything else keeps its sign, whether it came from a system or from the model.
 */
import { signsIn } from '../content-checks/signs.ts'
import { type ContentChecks, type ContentKind, isOpened, type Json } from '../contracts/index.ts'
import type { TalkTexts } from './texts.ts'

export interface EyesOptions {
  content: Pick<ContentChecks, 'reveal'>
  place: { areaId: string; caseId: string }
  /** The kinds that the area shows to people, by its settings of this moment. */
  shownToPeople(): readonly ContentKind[]
  /** All that the person has written in this conversation. */
  said(): Promise<readonly string[]>
}

export class Eyes {
  private readonly values = new Map<string, string>()
  private kinds = ''
  private own: Promise<Set<string>> | null = null

  constructor(private readonly options: EyesOptions) {}

  /** The person has written another message. */
  forgetOwn(): void {
    this.own = null
    // one that stood for nothing readable may be their own now
    for (const [sign, value] of this.values) if (sign === value) this.values.delete(sign)
  }

  async read(text: string): Promise<string> {
    const signs = signsIn(text)
    if (signs.length === 0) return text
    const { content, place } = this.options
    // whoever talks decides nothing, so what a step has decrypted stays its sign here
    const kinds = this.options.shownToPeople().filter((kind): boolean => !isOpened(kind))
    if (kinds.join() !== this.kinds) this.values.clear()
    this.kinds = kinds.join()
    const wanted: string[] = []
    for (const { sign, kind } of signs) {
      if (this.values.has(sign) || wanted.includes(sign)) continue
      if (kinds.includes(kind) || (await this.ownSigns()).has(sign)) wanted.push(sign)
      else this.values.set(sign, sign)
    }
    if (wanted.length > 0) {
      const value = (await content.reveal({ ...place, value: wanted as Json })).value as string[]
      wanted.forEach((sign, index) => this.values.set(sign, value[index]!))
    }
    let all = ''
    let at = 0
    for (const { start, end, sign } of signs) {
      all += text.slice(at, start) + this.values.get(sign)!
      at = end
    }
    return all + text.slice(at)
  }

  private ownSigns(): Promise<Set<string>> {
    this.own ??= this.options.said().then(
      (texts) => new Set(texts.flatMap((text) => signsIn(text).map(({ sign }) => sign))),
      (error: unknown) => {
        this.own = null
        throw error
      },
    )
    return this.own
  }
}

/** The words of these messages, the names of the files that came with them, and what the person has read before them in the chat program. */
export async function wordsOf(texts: TalkTexts, areaId: string, caseKey: Uint8Array | null, rows: ReadonlyArray<{ runId: string; said: Uint8Array }>): Promise<string[]> {
  const said = await Promise.all(rows.map((row) => texts.openSaid({ areaId, runId: row.runId }, caseKey, row.said)))
  return said.flatMap((one) => (one ? [one.text, ...(one.files ?? []).map(({ name }) => name), ...(one.before ?? []).flatMap(({ by, text }) => [by, text])] : []))
}
