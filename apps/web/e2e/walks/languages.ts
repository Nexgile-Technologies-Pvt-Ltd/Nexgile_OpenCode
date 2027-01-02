/** Which language a text is written in, by its letters and, between German and English, by the small words. Code in it says nothing. For the walk with people who do not write English. */
export type Language = 'de' | 'en' | 'ja' | 'ar'

// A word of both counts for neither ("in"), or for German when a question begins with it ("Was")
const WORDS = {
  de: /\b(?:der|die|das|den|dem|ein|eine|einen|und|ist|sind|wird|wurde|werden|nicht|mit|für|auf|im|von|zu|bei|jetzt|kein|keine|heute|soll|steht|was|wie|alles|bitte)\b/gi,
  en: /\b(?:the|a|an|and|is|are|were|not|with|for|on|of|to|by|now|no|this|that|it|when|instead)\b/gi,
}

/** undefined: letters of both, and no small word that tells, as in "Fix footer". */
export function languageOf(text: string): Language | undefined {
  const said = text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ').replace(/https?:\/\/\S+|\S*[/_]\S*|\S+\.(?:js|json|html|md|py|sql)\b/g, ' ')
  const letters = (said.match(/\p{L}/gu) ?? []).length
  if ((said.match(/\p{Script=Arabic}/gu) ?? []).length > letters * 0.3) return 'ar'
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(said) && (said.match(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/gu) ?? []).length > letters * 0.3) return 'ja'
  const [de, en] = [(said.match(WORDS.de) ?? []).length + (said.match(/[äöüß]/gi) ?? []).length, (said.match(WORDS.en) ?? []).length]
  return de === 0 && en === 0 ? undefined : de > en ? 'de' : 'en'
}

/** Whether a text can be read by who reads only this language. */
export function isIn(language: Language, text: string): boolean {
  const found = languageOf(text)
  return found === language || (found === undefined && (language === 'de' || language === 'en'))
}
