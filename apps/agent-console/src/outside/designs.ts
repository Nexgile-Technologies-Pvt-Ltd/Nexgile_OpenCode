/** The designs of the organisation for the emails of an area, as its page shows and changes them (docs/agents/mail-designs.md). */
import type { Answer } from '../api/client.ts'
import type { Shown } from '../state/console.tsx'
import { refusal } from './rules.ts'

export type Designs = Answer<'mail_designs.get'>
export type Design = Designs['designs'][number]

export interface DesignsPart {
  area: string
  data: Designs
  known: Shown<Designs>
  mayChange: boolean
}

/** The pages that designs here want in front of ours and that nobody has allowed, with the titles of the designs. */
export function frontsWanted({ designs, fronts }: Pick<Designs, 'designs' | 'fronts'>): Array<{ address: string; titles: string[] }> {
  const wanted = new Map<string, string[]>()
  for (const { title, look } of designs) if (look?.front && !fronts.some(({ address }) => address === look.front)) wanted.set(look.front, [...(wanted.get(look.front) ?? []), title])
  return [...wanted].map(([address, titles]) => ({ address, titles }))
}

type Written = Answer<'mail_designs.choose'>
/** For a dialog, which stays open with what was written when somebody else was faster. `gone`: what it was about is not here any more. */
export async function doneWith(answer: Promise<Pick<Written, 'outcome'>>): Promise<Written['outcome']> {
  const { outcome } = await answer
  if (outcome === 'changed') throw refusal('changed')
  return outcome
}
