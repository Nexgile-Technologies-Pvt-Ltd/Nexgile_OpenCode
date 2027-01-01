import { count } from './metrics.js'

export function search(index, words, { most = 20 } = {}) {
  count('search')
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean)
  return index.filter(({ title }) => wanted.every((word) => title.toLowerCase().includes(word))).slice(0, most)
}
