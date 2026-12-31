/** Code that was made up for these tests: long enough to be a passage. */
export const QUEUE = `export class WaitingLine {
  constructor(size) {
    this.size = size
    this.items = new Array(size)
    this.head = 0
    this.count = 0
  }
  push(item) {
    if (this.count === this.size) throw new Error('full')
    const at = (this.head + this.count) % this.size
    this.items[at] = item
    this.count += 1
    return this.count
  }
  take() {
    if (this.count === 0) return undefined
    const item = this.items[this.head]
    this.items[this.head] = undefined
    this.head = (this.head + 1) % this.size
    this.count -= 1
    return item
  }
  drain(work) {
    let done = 0
    while (this.count > 0 && done < this.size) {
      work(this.take(), done)
      done += 1
    }
    return done
  }
}
`
export const PARSER = `export function readPairs(text, options = {}) {
  const pairs = {}
  const sign = options.sign || '='
  for (const part of text.split(options.between || '&')) {
    const at = part.indexOf(sign)
    const key = at < 0 ? part : part.slice(0, at)
    const value = at < 0 ? '' : part.slice(at + 1)
    if (!key && !options.keepsEmpty) continue
    if (Object.hasOwn(pairs, key)) {
      if (Array.isArray(pairs[key])) pairs[key].push(value)
      else pairs[key] = [pairs[key], value]
    } else pairs[key] = value
  }
  return pairs
}
`
