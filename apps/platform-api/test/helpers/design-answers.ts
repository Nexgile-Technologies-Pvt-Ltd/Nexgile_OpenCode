/**
 * DGN-3: what a scripted agent answers when a long recovery run asks it for the designs of the features that an area or a branch wrote before
 * (docs/specs/recovery-runs.md, "The designs of the features"). For the test worlds that are about something else.
 */
import { designPageHeadings } from '@nexgile/spec-model/design-pages'

/** Whether an answer writes how features work inside, and no features. */
export const asksForDesigns = (prompt: string): boolean => prompt.includes('## This answer writes how some features work inside')

const PROPOSE = /^#### Feature \d+\n\n<untrusted_title>\n(.+)\n<\/untrusted_title>\n\nPropose its design with `name` (\S+);/
const OPEN = /<untrusted_open_flags>\n([\s\S]*?)\n<\/untrusted_open_flags>/

export interface DesignAsked {
  feature: string
  /** The name that the prompt gives the design. */
  name: string
  /** What `open` of `propose_document` has to say, of each open point of the feature. */
  open: Array<{ flag: string; today: string; otherwise: string }>
}

/** The features of such a prompt that have no design. */
export const designsAsked = (prompt: string): DesignAsked[] =>
  prompt.split(/^(?=#### Feature \d+$)/m).flatMap((part) => {
    const [, feature, name] = PROPOSE.exec(part) ?? []
    if (!feature || !name) return []
    const keys = [...(OPEN.exec(part)?.[1] ?? '').matchAll(/^- `([0-9a-f]{8})`/gm)].map((m) => m[1]!)
    return [{ feature, name, open: keys.map((flag) => ({ flag, today: 'The code does what it does.', otherwise: 'The service has to do it in the other way.' })) }]
  })

/** A design with all of its sections, each with a sentence. `said`: what stands in the first one; its headings are left out. */
export function designText(said = ''): string {
  const body = said.split('\n').filter((line) => !line.startsWith('#')).join('\n').trim()
  return designPageHeadings('feature', 'en').map((h, i) => `## ${h}\n\n${i === 0 && body !== '' ? body : 'The service does it.'}\n`).join('\n')
}
