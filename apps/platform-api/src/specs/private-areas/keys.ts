const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** A project key that nobody sees: six random letters or digits, so many areas find a free one. */
export function privateAreaKey(random: (n: number) => number = (n) => Math.floor(Math.random() * n)): string {
  const chars = `${LETTERS}0123456789`
  return LETTERS[random(LETTERS.length)]! + Array.from({ length: 5 }, () => chars[random(chars.length)]!).join('')
}
