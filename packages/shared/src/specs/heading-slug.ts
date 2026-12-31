/**
 * The slug of a heading's text, as citations name it and the editor finds it: lower case, letters and digits of any
 * script kept, everything else one hyphen, at most 100 characters ("Requirement 3: Account lockout" →
 * `requirement-3-account-lockout`). Empty when the text has no letter or digit.
 */
export function agentChatHeadingSlug(text: string): string {
  const slug = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|(?<!-)-+$/g, '');
  return [...slug].slice(0, 100).join('').replace(/(?<!-)-+$/, '');
}
