/** The late texts of a language: `scripts/late-texts.ts` answers for `?late`. */
declare module '*.json?late' {
  const texts: Record<string, string>
  export default texts
}
