/** The kinds of personal data in words, as a list in a sentence. Keys and passwords are the last one. */
import { PERSONAL_SHAPES as PERSONAL, SHAPES_BY_CHOICE as BY_CHOICE } from '@nexgile/agent-spec/content'
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'

export { PERSONAL_SHAPES as PERSONAL, SHAPES_BY_CHOICE as BY_CHOICE } from '@nexgile/agent-spec/content'

export type Content = Answer<'area.get'>['content']
export type Place = keyof Content['places']
export type Kind = keyof Content['places'][Place]
/** What people may be shown. What a step has decrypted is no kind that a rule finds. */
export type KindForPeople = Content['shownToPeople'][number]
export type Rule = Content['places'][Place][Kind]

export const kindsToHide: readonly Kind[] = [...PERSONAL, ...BY_CHOICE, 'secret']
/** What a connection can be told not to give away. The kinds that an area asks for by name are found by a part of the area (GRD-7). */
export const hideable = ({ features = [] }: { features?: readonly string[] | undefined }): readonly Kind[] =>
  features.includes('organization_rules') ? kindsToHide : kindsToHide.filter((kind) => !BY_CHOICE.some((one) => one === kind))

/** `names of people, postal addresses, IP addresses`. `isStart`: the sentence begins with it. */
export function kindsInWords({ t, language }: Texts, kinds: ReadonlyArray<Kind | KindForPeople>, isStart = false): string {
  const inOrder = [...kindsToHide, 'opened' as const].filter((kind) => kinds.includes(kind))
  const words = inOrder.map((kind, index) => {
    const word = t(`content.kind.${kind}`)
    // German writes its nouns with a capital wherever they stand, and nobody writes `iP addresses`
    return language !== 'en' || (isStart && index === 0) || /^\p{Lu}{2}/u.test(word) ? word : word[0]!.toLowerCase() + word.slice(1)
  })
  return new Intl.ListFormat(language, { type: 'unit', style: 'long' }).format(words)
}
