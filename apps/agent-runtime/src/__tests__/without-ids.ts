/**
 * What the program made itself is taken out: ids, checksums and times. A test that says "4711 stands nowhere in the log" looks for the number of the case, and
 * four digits stand in some id by chance about once in a hundred runs. Nothing else goes: an account number without spaces, or a card, is still found.
 */
const MADE = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\b[0-9a-f]{32,}\b|\d{4}-\d\d-\d\dT[\d:.]+Z?|\b1[78]\d{11}\b/gi
export const withoutIds = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value)).replace(MADE, '…')
