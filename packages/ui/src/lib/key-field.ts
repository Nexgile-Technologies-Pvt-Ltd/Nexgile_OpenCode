/**
 * For each field that takes a key, a token or a password of something else than the account of the person who sits there: `<input type="password" {...KEY_FIELD} />`.
 *
 * A browser fills what it has saved for an address into each password field of that address, as soon as it stands there, and the name into the field before it. With
 * `autoComplete="off"` it does that all the same. Whoever let it keep the key of one provider then saves that key as the one of another, and sends it there. Only
 * `new-password` says that nothing saved belongs here. The others say the same to the programs that people install for their passwords, and keep a key from a service for
 * spelling and from the capital letters of a phone.
 */
export const KEY_FIELD = {
  autoComplete: 'new-password',
  autoCapitalize: 'none',
  autoCorrect: 'off',
  spellCheck: false,
  'data-1p-ignore': '',
  'data-bwignore': '',
  'data-lpignore': 'true',
} as const
