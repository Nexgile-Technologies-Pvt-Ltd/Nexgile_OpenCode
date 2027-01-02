import type { AreaOfMe } from '../pages/index.ts'

/** Those with all these words in their name or their id, in any order of the words and whatever the letters have above them. */
export function areasWith<Area extends Pick<AreaOfMe, 'id' | 'name'>>(areas: readonly Area[], search: string): readonly Area[] {
  const words = plain(search).split(/\s+/).filter((word) => word !== '')
  return words.length === 0 ? areas : areas.filter(({ id, name }) => {
    const all = `${plain(name)} ${id}`
    return words.every((word) => all.includes(word))
  })
}
// "Zurich" finds "Zürich", and the "ß" of "Gießen" is the "ss" that somebody types
const plain = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ß', 'ss')
