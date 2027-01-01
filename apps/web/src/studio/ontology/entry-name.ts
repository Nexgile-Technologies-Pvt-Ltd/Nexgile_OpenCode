/** What an entry is called, and its kind. A page that shows no more of it takes them from here: `entry-words.ts` brings the whole schema of a map along, which is larger than most pages. */
import type { TFunction } from 'i18next'
import { Blocks, Box, Calculator, Eye, Gavel, GitCompareArrows, Link2, MessageCircleQuestionMark, Split, WholeWord, Zap, type LucideIcon } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { MapKind } from './map-entry'

export const kindWord = (t: TFunction, kind: MapKind): string => t(`studio.map.kind.${kind}`)
/** What people call it, or else its id. */
export const entryName = ({ title, id }: { title: string | null; id: string }): string => written(title?.trim() || id)
export const KIND_ICON: Readonly<Record<MapKind, LucideIcon>> = { action: Zap, rule: Gavel, variant: Split, link: Link2, read: Eye, object: Box, number: Calculator, example: MessageCircleQuestionMark, thing: Blocks, word: WholeWord, match: GitCompareArrows }
