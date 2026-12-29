/** Each line as a sentence of its own: a title has no full stop, and would run into what follows. */
export function wordsOf(box: HTMLElement): string {
  return box.innerText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => (/[.!?:…]["”“»«]?$/.test(line) ? line : `${line}.`))
    .join(' ')
}
