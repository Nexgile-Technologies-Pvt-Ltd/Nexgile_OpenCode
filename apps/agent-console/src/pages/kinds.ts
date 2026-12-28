/** The kinds of personal data in words, as a list in a sentence. Keys and passwords are the last one. */
import { PERSONAL_SHAPES as PERSONAL } from '@nexgile/agent-spec/content'
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'

export { PERSONAL_SHAPES as PERSONAL } from '@nexgile/agent-spec/content'

export type Content = Answer<'area.get'>['content']
export type Place = keyof Content['places']
export type Kind = keyof Content['places'][Place]
export type Rule = Content['places'][Place][Kind]

/** `names of people, postal addresses, IP addresses`. `isStart`: the sentence begins with it. */
export function kindsInWords({ t, language }: Texts, kinds: readonly Kind[], isStart = false): string {
  const inOrder = [...PERSONAL, 'secret' as const].filter((kind) => kinds.includes(kind))
  const words = inOrder.map((kind, index) => {
    const word = t(`content.kind.${kind}`)
    // German writes its nouns with a capital wherever they stand, and nobody writes `iP addresses`
    return language !== 'en' || (isStart && index === 0) || /^\p{Lu}{2}/u.test(word) ? word : word[0]!.toLowerCase() + word.slice(1)
  })
  return new Intl.ListFormat(language, { type: 'unit', style: 'long' }).format(words)
}
