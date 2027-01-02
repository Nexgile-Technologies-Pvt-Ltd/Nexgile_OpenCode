/** Tells the language of a text from its letters and from the small words that every sentence has. No model and no list of all words. */
import type { JudgeLanguage } from '../schema/index.ts'

/** Letters that only one of our languages has, or nearly so. Japanese comes before Chinese, because it uses its signs too. */
const SCRIPTS: ReadonlyArray<[JudgeLanguage, RegExp]> = [
  ['ja', /[\p{sc=Hiragana}\p{sc=Katakana}]/gu], ['ko', /\p{sc=Hangul}/gu], ['zh', /\p{sc=Han}/gu], ['ar', /\p{sc=Arabic}/gu], ['he', /\p{sc=Hebrew}/gu], ['el', /\p{sc=Greek}/gu], ['th', /\p{sc=Thai}/gu], ['hi', /\p{sc=Devanagari}/gu],
]

/** The most usual small words of each language. A word that several have counts less for each of them. */
export const WORDS: Partial<Record<JudgeLanguage, string>> = {
  cs: 'a je se na v že to s do z si jsem by ale jako tak jsou po pro od nebo když jsme vás vám bude byl není váš prosím děkujeme',
  da: 'og i at det er en til på af for ikke der den med de har som kan vi du jeg om et men vil din dit os når hvis tak være bliver',
  de: 'der die das und ist nicht wir sie ich ein eine zu den mit für auf von im dem es sich haben auch ihre ihr ihnen wird sind bei an nach oder wenn aus bitte vielen dank uns werden kann',
  en: 'the and to of a in is that it you for on are with your we have this not be will as can or if by from has an was at our please thank would do',
  es: 'de la que el en y a los se del las por un para con no una su al es lo como más pero sus le ha me si sin este ya está gracias usted hemos',
  fi: 'ja on ei että se en oli hän mutta ovat kun niin tai jos myös olet me te teidän sinun kiitos voit meidän ole tämä kanssa joka mukaan sekä',
  fr: 'de la le et les des en un du une que est pour qui dans par plus pas au sur ne se vous nous votre avec ce il sont ou été merci avez cette aux',
  hu: 'a az és hogy nem is egy van ez meg de csak már ha vagy mint kell még azt el ön önnek köszönjük kérjük lesz volt majd nincs lehet',
  it: 'di e il la che è un a per in una sono non con si le da del i al come più ma della ha lo se nel alla gli ci abbiamo grazie suo può',
  nl: 'de het een en van ik te dat die in je niet is op zijn met voor er aan wij u hebben uw om naar ook als maar bij dan wordt kunnen bedankt onze deze',
  no: 'og i det er på en til som å for av at med de ikke har den vi du jeg om et men vil kan din ditt oss når hvis takk være blir etter',
  pl: 'i w nie na się z do to że jest o a jak za od po dla czy ale przez są być pan pani państwa dziękujemy prosimy tego został może ma ten',
  pt: 'de a o que e do da em um para é com não uma os no se na por mais as dos como mas foi ao ele das tem seu sua ou você obrigado nós está pode',
  ro: 'de și în a la cu nu este o că pe se din pentru un au mai care sunt am fost dar ca sau vă dumneavoastră mulțumim poate dacă fi al',
  ru: 'и в не на я что он с как это по но мы вы за от так его для из у же к о или если вас вам ваш мы спасибо будет можно был нет',
  sv: 'och i att det är en som på för av med den till inte har de ett om vi du jag kan men från din ditt oss när var vill tack vara blir eller',
  tr: 've bir bu için ile da de çok daha olarak gibi en ne var ama o kadar sonra değil olan siz sizin teşekkür lütfen veya biz mi her ederiz olduğu',
  uk: 'і в не на що з я у та це до як за ви ми він від для по або якщо вас вам ваш його але ці дякуємо буде можна був є чи про',
}
const LISTS = Object.entries(WORDS).map(([language, words]) => [language as JudgeLanguage, new Set(words.split(' '))] as const)
/** In how many languages a word is one of these. */
const SHARED = new Map<string, number>()
for (const [, words] of LISTS) for (const word of words) SHARED.set(word, (SHARED.get(word) ?? 0) + 1)

/** "The", "und", "pour": a word that every sentence of a language has. */
export const isSmallWord = (word: string): boolean => SHARED.has(word.toLowerCase())

/** Enough of a text to know its language. */
const LOOKED_AT = 20_000
/** The best one has to be so much better than the next one. */
const CLEAR = 1.25

/** Null: there is too little to tell. */
export function languageOf(text: string): JudgeLanguage | null {
  const part = text.slice(0, LOOKED_AT).normalize('NFC')
  const letters = part.match(/\p{L}/gu)?.length ?? 0
  if (letters === 0) return null
  const signs = SCRIPTS.map(([language, script]) => [language, part.match(script)?.length ?? 0] as const)
  const kana = signs[0]![1]
  // a few signs of kana are enough: a Japanese text is full of Chinese ones
  if (kana > 0 && kana + signs[2]![1] > letters / 2) return 'ja'
  const script = signs.find(([, count]) => count > letters / 2)
  if (script) return script[0]
  const words = part.toLowerCase().match(/\p{L}+/gu) ?? []
  const points = LISTS.map(([language, known]) => [language, words.reduce((sum, word) => sum + (known.has(word) ? 1 / SHARED.get(word)! : 0), 0)] as const).sort((a, b) => b[1] - a[1])
  const [best, next] = points as [(typeof points)[number], (typeof points)[number]]
  return best[1] >= 1 && best[1] >= next[1] * CLEAR ? best[0] : null
}
