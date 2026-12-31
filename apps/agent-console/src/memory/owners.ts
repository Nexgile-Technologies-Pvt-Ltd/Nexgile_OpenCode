/** Whom entries of programs can be about. The page of the access keys has these words, too, and none of the others of the memory. */
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

/** An area names others in its settings. */
const OWNERS = ['customer', 'person', 'case', 'area'] as const
export const isUsual = (name: string): name is (typeof OWNERS)[number] => (OWNERS as readonly string[]).includes(name)
export const ownersText = ({ t }: Pick<Texts, 't'>, name: string): string => (isUsual(name) ? t(`memories.owners.${name}`) : visible(name))
/** The same in the middle of a line. */
export const ownersInText = ({ t }: Pick<Texts, 't'>, name: string): string => (isUsual(name) ? t(`memories.owners.in.${name}`) : visible(name))
