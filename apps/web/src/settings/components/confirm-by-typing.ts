/**
 * The rule of `ConfirmByTyping` (WEB-07 step 1): the button is enabled only when the typed text equals the expected
 * text exactly, case and spaces included (as WEB-04's workspace delete). Nothing is trimmed: a slug typed with a
 * trailing space is not the slug.
 */
export function confirmMatches(typed: string, expected: string): boolean {
  return expected.length > 0 && typed === expected
}
