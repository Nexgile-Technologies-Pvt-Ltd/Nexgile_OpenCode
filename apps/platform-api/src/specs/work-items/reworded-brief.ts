/**
 * The brief's section about requirements that say something else than when the work on the item began (or, before that,
 * when the item got them). The criteria of a brief are always today's, but the purpose of the item, the code and the tests
 * may be of the words before: without this an agent that goes on with begun work reads two things and is not told which is newer.
 */
import type { OrgTx } from '@nexgile/db'
import { rewordedOf } from './begun-with.ts'
import { briefSectionIds, registerBriefSection, unregisterBriefSection } from './brief.ts'

/** The brief's section id. */
export const REWORDED_BRIEF_SECTION = 'work-items.reworded'

const SHOWN = 20
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

export async function rewordedBriefSection(tx: OrgTx, itemId: string): Promise<string | null> {
  const it = await rewordedOf(tx, itemId)
  if (!it) return null
  const shown = it.lines.slice(0, SHOWN)
  const out = it.isBegun
    ? [
        '## Requirements that changed since the work began',
        '',
        'The criteria above are what counts today. Code and tests that were written for the words before may have to change: compare them with today\'s before you go on, and say in the pull request what you changed for it.',
      ]
    : ['## Requirements that changed since the item was written', '', 'The criteria above are what counts today. The purpose may still speak of the words before.']
  out.push('')
  for (const line of shown) {
    out.push(`- **${line.criterion}** (changed ${line.since.slice(0, 10)})`)
    out.push(`  - Before: ${line.then === null ? 'it was not part of the requirement' : oneLine(line.then)}`)
    if (line.movedTo) out.push(`  - What it said before is **${line.movedTo}** now`)
    out.push(`  - Now: ${line.now === null ? 'it is not in the requirements any more' : oneLine(line.now)}`)
  }
  if (it.lines.length > shown.length) out.push(`- and ${it.lines.length - shown.length} more`)
  return out.join('\n')
}

/** Register the brief section for this process; the app is built more than once in tests. */
export function registerRewordedBriefSection(): void {
  if (briefSectionIds().includes(REWORDED_BRIEF_SECTION)) unregisterBriefSection(REWORDED_BRIEF_SECTION)
  registerBriefSection(REWORDED_BRIEF_SECTION, (tx, item) => rewordedBriefSection(tx, item.id))
}
