/** The first `most` characters of a text, and never half of an emoji: `slice` alone can cut one in two, and then a page shows �. */
export const startOf = (text: string, most: number): string => (text.length <= most ? text : text.slice(0, most).replace(/[\ud800-\udbff]$/, ''))
