/** What an entry is called, its kind, whose it is and where it came from. A page or a list that shows no more of it takes them from here: `entry-words.ts` brings the whole schema of a map along, which is larger than most pages. */
import type { TFunction } from 'i18next'
import { Blocks, Box, Calculator, Eye, Gavel, GitCompareArrows, Link2, MessageCircleQuestionMark, Split, WholeWord, Zap, type LucideIcon } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { speakerOf, sources, who } from '../changes/phrase'
import type { MapKind } from './map-entry'

export const kindWord = (t: TFunction, kind: MapKind): string => t(`studio.map.kind.${kind}`)
/** What people call it, or else its id. A link is called by its word, and its two ends say what it is about: "Order belongs to Customer". */
export const entryName = ({ title, id, ends }: { title: string | null; id: string; ends?: { from: string; to: string } | undefined }): string => {
  const name = title?.trim() || id
  return written(ends ? `${ends.from} ${name} ${ends.to}` : name)
}
export const KIND_ICON: Readonly<Record<MapKind, LucideIcon>> = { action: Zap, rule: Gavel, variant: Split, link: Link2, read: Eye, object: Box, number: Calculator, example: MessageCircleQuestionMark, thing: Blocks, word: WholeWord, match: GitCompareArrows }

/** `role:finance-lead` as "the role finance-lead", and a person by their address. Null is nobody. */
export const ownerWords = (t: TFunction, owner: string | null): string => (owner === null ? t('studio.map.noOwner') : written(who(owner, speakerOf(t, 'action'))))
/** `database orders` as "the database orders". */
export function sourceWords(t: TFunction, source: string): string {
  const [, kind, ref] = /^(\S+) (.*)$/s.exec(source) ?? []
  return written(kind && ref ? sources({ kind, ref }, speakerOf(t, 'action')) : source)
}
