/** Who reads the pages of an area, and how well: `page_reading.get` (docs/agents/files.md). */
import type { Answer } from '../../api/client.ts'

export type PageReading = Answer<'page_reading.get'>
export type Choice = PageReading['choices'][number]
export type Service = PageReading['services'][number]
export type ReadingTest = PageReading['tests'][number]
export type Score = ReadingTest['score']
export type Tried = Answer<'page_reading.try'>
export type Extra = Service['extras'][number]

/** So long a page may take when somebody tries a reader: this machine can have others before it. */
export const TRY_TAKES = 240_000

/** What a made-up page looks like after a trial, or after a test: only the kinds that stand on it. */
export const kindsOf = ({ kinds }: Pick<Score, 'kinds'>): Score['kinds'] => kinds.filter(({ all }) => all > 0)
/** The newest test that is over, of whoever reads the pages today. Without one, nobody knows how well it goes. */
export const measuredOf = (tests: readonly ReadingTest[]): ReadingTest | null => tests.find(({ state, isNow }) => state === 'done' && isNow) ?? null
export const runningOf = (tests: readonly ReadingTest[]): ReadingTest | null => tests.find(({ state }) => state === 'running') ?? null
