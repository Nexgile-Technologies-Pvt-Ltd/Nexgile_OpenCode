/**
 * The classes of information that an authority gives to what it writes (GRD-3, docs/agents/classes-of-information.md), such as PROTECTED. Each scheme has
 * its own, from the lowest to the highest. The words stand in databases, in signed rules and in packages, so they never change. A scheme of another
 * country is one more entry here, with words that no other scheme has.
 */
export const CLASS_SCHEMES = {
  /** The Protective Security Policy Framework of Australia, Release 2026, part 9. */
  pspf: { unofficial: 'UNOFFICIAL', official: 'OFFICIAL', 'official-sensitive': 'OFFICIAL: Sensitive', protected: 'PROTECTED', secret: 'SECRET', 'top-secret': 'TOP SECRET' },
} as const satisfies Record<string, Readonly<Record<string, string>>>
export type ClassScheme = keyof typeof CLASS_SCHEMES
export type InformationClass = { [Scheme in ClassScheme]: keyof (typeof CLASS_SCHEMES)[Scheme] }[ClassScheme]

export const CLASS_SCHEME_IDS = Object.keys(CLASS_SCHEMES) as [ClassScheme, ...ClassScheme[]]
const RANKS = new Map<string, { scheme: ClassScheme; rank: number; name: string }>(
  CLASS_SCHEME_IDS.flatMap((scheme) => Object.entries(CLASS_SCHEMES[scheme]).map(([id, name], rank) => [id, { scheme, rank, name }] as const)),
)
export const INFORMATION_CLASSES = [...RANKS.keys()] as [InformationClass, ...InformationClass[]]
export const isInformationClass = (word: unknown): word is InformationClass => typeof word === 'string' && RANKS.has(word)
export const classesOf = (scheme: ClassScheme): InformationClass[] => Object.keys(CLASS_SCHEMES[scheme]) as InformationClass[]
export const schemeOf = (one: InformationClass): ClassScheme => RANKS.get(one)!.scheme
/** As it is written on a page: "OFFICIAL: Sensitive". It is the same in every language. */
export const nameOfClass = (one: InformationClass): string => RANKS.get(one)!.name

/** How high it is in its scheme, from 0. */
export const rankOfClass = (one: InformationClass): number => RANKS.get(one)!.rank

/** Whether `one` is at least as high as `other`. Classes of two schemes cannot be compared, and then the answer is no. */
export const isAtLeast = (one: InformationClass, other: InformationClass): boolean => schemeOf(one) === schemeOf(other) && RANKS.get(one)!.rank >= RANKS.get(other)!.rank
/** The highest of them: of a case with documents of two classes the higher one holds. Null: none of them has one. */
export const highestClass = (classes: Iterable<InformationClass | null | undefined>): InformationClass | null => {
  let highest: InformationClass | null = null
  for (const one of classes) if (one && (highest === null || RANKS.get(one)!.rank > RANKS.get(highest)!.rank)) highest = one
  return highest
}

/** What people write for a class: its name in small or capital letters, with or without the space, or its word here. Null: it is none. */
export function classInWords(words: string, scheme: ClassScheme): InformationClass | null {
  const plain = (text: string): string => text.toLowerCase().replace(/[^a-z]+/g, '')
  return classesOf(scheme).find((one) => plain(one) === plain(words)) ?? null
}
