import { visible } from '../ui/outside.ts'

/** `Qdrant, help-desk-v3`. It stands alone, so that whoever says it needs no other words of the pages. Null: the Runtime has not made it yet. */
export const nameOfIndex = ({ title, index }: { title: string; index: string | null }): string => (index === null ? visible(title) : `${visible(title)}, ${visible(index)}`)
