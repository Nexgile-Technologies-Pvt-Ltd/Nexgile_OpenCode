/** Which kinds of findings the nightly look has. Without texts, because the parts of every page of the memory show their number. */
import type { Answer } from '../api/client.ts'

export type Health = Answer<'memory.health'>
export type Finding = Answer<'memory.findings'>['findings'][number]
export type What = Finding['what']
/** In the order in which the page has them. */
export const FINDINGS = ['same', 'against', 'old', 'no_source', 'left'] as const satisfies readonly What[]

export const isWhat = (text: string | null): text is What => (FINDINGS as readonly (string | null)[]).includes(text)
export const openIn = ({ open }: Pick<Health, 'open'>): number => FINDINGS.reduce((sum, what) => sum + open[what], 0)
