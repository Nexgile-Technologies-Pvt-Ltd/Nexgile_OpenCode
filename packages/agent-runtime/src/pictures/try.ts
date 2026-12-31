/** Tries the model that makes pictures before an agent needs it: one small picture, of nothing that says something about the company. The page "Models" and the command `try-models` ask it with this code. */
import { OF_NO_CASE, withTextsOf } from '../classes/index.ts'
import type { Decimal } from '../contracts/index.ts'
import type { ModelLine } from '../models/index.ts'
import type { AsksForPictures, PictureModels } from './models.ts'
import { DOTS } from './vendors.ts'

const WORDS = 'One brown parcel on a white ground. A simple flat drawing with few colours and without any words.'

export interface PicturesTried {
  problem: { code: string; message: string; passes: boolean } | null
  line: ModelLine
  /** Null: nobody can say it. */
  costUsd: Decimal | null
}

export async function tryPictures(models: Pick<PictureModels, 'make'>, asks: AsksForPictures, signal: AbortSignal): Promise<PicturesTried> {
  const begun = performance.now()
  const made = await withTextsOf(OF_NO_CASE, () => models.make(asks, { words: WORDS, size: 'square', number: 1 }, signal))
  const ms = Math.round(performance.now() - begun)
  const failed = (code: string, message: string, more: { passes?: true; costUsd?: null } = {}): PicturesTried =>
    ({ problem: { code, message, passes: more.passes === true }, line: { state: 'no', message, ms }, costUsd: more.costUsd === null ? null : '0' })
  if (made.kind === 'stopped') return failed('stopped', 'Somebody has stopped this model or its connection.', { passes: true })
  if (made.kind === 'refused') return failed('filtered', 'The provider refuses even the words "one brown parcel". Look at the rules of your account there.')
  if (made.kind === 'failed') return failed(made.code, made.message, { ...(made.isAway && { passes: true }), ...(made.mayHaveCost && { costUsd: null }) })
  const { width, height, type } = made.pictures[0]!
  const wanted = DOTS.square
  const other = width === wanted.width && height === wanted.height ? '' : ` It was asked for ${wanted.width} × ${wanted.height}.`
  return { problem: null, line: { state: 'yes', message: `It made a picture of ${width} × ${height} dots, as ${type.replace('image/', '').toUpperCase()}.${other}`, ms }, costUsd: made.costUsd }
}
