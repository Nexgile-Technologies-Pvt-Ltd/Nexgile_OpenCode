/** What a start needs of the texts of a language, `en.json?start&late`, with the files of all late ones of this language: `scripts/late-texts.ts` writes both. */
declare module '*?start&late' {
  const texts: Record<string, string>
  export default texts
  export const late: Readonly<Record<import('./late.ts').LateTexts, () => Promise<{ default: Record<string, string> }>>>
}
