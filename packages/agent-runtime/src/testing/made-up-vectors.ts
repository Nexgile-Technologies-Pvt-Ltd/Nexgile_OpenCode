/** A model for the search by meaning that knows some things by several names, in two languages: a test asks for one of them and finds the other. */
import { wordsOf } from '@nexgile/agent-spec/documents'
import { type Made, ofLengthOne, passageText, type PassageText, type SortingModel, type VectorModel, type VectorModels } from '../search/index.ts'

/** One thing in each line. */
const THINGS = [
  ['refund', 'refunds', 'reimburse', 'reimbursement', 'erstattung', 'erstatten', 'money'],
  ['vacation', 'holiday', 'holidays', 'leave', 'urlaub', 'ferien'],
  ['outage', 'downtime', 'ausfall', 'störung'],
  ['cancel', 'cancellation', 'kündigung', 'kündigen', 'terminate'],
  ['delivery', 'shipping', 'lieferung', 'versand'],
  ['price', 'cost', 'preis', 'kosten'],
]
const SIZE = 384

/** What a text is about counts most, and each other word a little. */
export function madeUpMeaning(text: string, size = SIZE): Float32Array {
  const vector = new Float32Array(size)
  for (const word of wordsOf(text)) {
    const thing = THINGS.findIndex((names) => names.includes(word))
    if (thing >= 0) vector[thing] = 1
    else vector[THINGS.length + (Bun.hash.crc32(word) % (size - THINGS.length))]! += 0.05
  }
  return ofLengthOne(vector) ?? new Float32Array(size).fill(1 / Math.sqrt(size))
}

export interface MadeUpVectorModel extends VectorModel {
  /** What it was asked, in order. */
  readonly questions: string[]
  /** The texts of each call. */
  readonly calls: PassageText[][]
}

export interface MadeUpVectorsOptions {
  name?: string
  /** The numbers in one vector. */
  size?: number
  isHere?: boolean
  labels?: readonly string[]
  least?: number | null
  scale?: VectorModel['scale']
  atOnce?: number
  sideBySide?: number
  /** Before each answer: waits, or throws. */
  before?(kind: 'question' | 'passage', texts: readonly string[], signal: AbortSignal): Promise<void> | void
}

export function madeUpVectorModel({ name = 'made-up@1:384', size = SIZE, isHere = true, labels = [], least = 0.5, scale = null, atOnce = 4, sideBySide = 2, before }: MadeUpVectorsOptions = {}): MadeUpVectorModel {
  const questions: string[] = []
  const calls: PassageText[][] = []
  return {
    name, called: [name], isHere, labels, least, scale, atOnce, sideBySide, questions, calls,
    async question(text, signal) {
      questions.push(text)
      await before?.('question', [text], signal)
      return madeUpMeaning(text, size)
    },
    async passages(texts, signal): Promise<Made> {
      calls.push([...texts])
      await before?.('passage', texts.map(passageText), signal)
      return { vectors: texts.map((one) => madeUpMeaning(passageText(one), size)), tokens: isHere ? null : texts.length * 100 }
    },
  }
}

/** All areas have this model, until a test says another one. A model that was there before can still be asked. */
export function madeUpModels(first: VectorModel | null): VectorModels & { now: VectorModel | null; /** Whoever sorts what was found. */ sorter: SortingModel | null } {
  const known = new Map<string, VectorModel>()
  const models: ReturnType<typeof madeUpModels> = {
    now: first,
    sorter: null as SortingModel | null,
    sorting: () => models.sorter,
    of() {
      if (models.now) known.set(models.now.name, models.now)
      return models.now && { model: models.now, uses: { connection: 'made-up', model: models.now.name } }
    },
    again: (_area: string, name: string) => known.get(name) ?? null,
    by: (_area, { model }) => known.get(String(model)) ?? null,
    close: async () => {},
  }
  if (first) known.set(first.name, first)
  return models
}
