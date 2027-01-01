/**
 * For whoever has a page open while somebody turns its part off (RDY-1). Whoever comes to such an address anew reads that there is no such page, because what is off
 * says nothing about itself. But whoever was there a moment ago has to know that nothing of theirs is lost.
 */
import { withLateTexts } from '../i18n/index.ts'

export const PART_OFF = { path: 'part-off', load: async () => (await withLateTexts(import('./PartOff.tsx'), 'partOff')).PartOff }
