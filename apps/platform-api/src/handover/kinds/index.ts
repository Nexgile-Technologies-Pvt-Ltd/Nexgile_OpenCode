/** Every kind of thing a person can look after, in the order of `HANDOVER_KINDS`. */
import { HANDOVER_KINDS, type HandoverKind } from '@nexgile/platform-client'
import type { OwnedKind } from '../kind.ts'
import { ORG_KINDS } from './org.ts'
import { SPEC_KINDS } from './specs.ts'
import { STUDIO_KINDS } from './studio.ts'
import { WORK_KINDS } from './work.ts'

const BY_KIND = new Map<HandoverKind, OwnedKind>([...SPEC_KINDS, ...WORK_KINDS, ...ORG_KINDS, ...STUDIO_KINDS].map((k) => [k.kind, k]))

export function kindOf(kind: HandoverKind): OwnedKind {
  const found = BY_KIND.get(kind)
  if (!found) throw new Error(`handover: no functions for the kind "${kind}"`)
  return found
}

export const ALL_KINDS: readonly OwnedKind[] = HANDOVER_KINDS.map(kindOf)
