/** The text of a note, as the list of notes shows it. */
const SIGNS: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" }
export const asText = (html: string): string => html.replace(/<(?:br|\/p|\/li|\/div)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&(#39|\w+);/g, (whole, name: string) => SIGNS[name] ?? whole).trim()
