/**
 * Days, times of the day and ages (GRD-7), in the way of a letter, a form or a program: `3 May 2026`, `3.–10. Mai`, `05/2026`, `14:30`, `42 years old`. They say
 * nothing about a person alone. Beside a town and a job they lead to one, so an area can hide them, each kind alone.
 *
 * What is no day of the calendar stays: `in three weeks`, `on Monday`, a year alone, and the number of a version.
 */
import type { Beside } from '../beside.ts'
import { dayExists } from '../check-digits.ts'
import type { ContentShape } from '../../contracts/index.ts'
import { eachMatch, type Rest } from '@nexgile/agent-spec/orders'
import { ANY_MONTH, MONTH, WHOLE_MONTH } from './months.ts'
import { ORDINALS } from './ordinals.ts'

type Found = (kind: ContentShape, start: number, end: number, value: string) => void

// ── the parts of a day ──────────────────────────────────────────────────────

const YEAR = String.raw`(?:1[89]|20)\d{2}(?!\d)`
const DAY = String.raw`(?:0?[1-9]|[12]\d|3[01])(?!\d)`
/** `3rd`, `3.`, `1er`, `3º`. */
const DAY_END = String.raw`(?:st|nd|rd|th|er|º|ª|\.|-го)?(?!\p{L})`
const THE = String.raw`(?:the |den |dem |zum |le |el |il |de )?`
const AND = String.raw`(?: ?- ?| ?, ?(?:and |und |et |y )?| ?/ ?| ?& ?| (?:to|till|until|through|and|or|bis|und|oder|au|et|ou|al|a|y|e|o|tot|en|t/m|do|i|og|och|til) )${THE}`
/** `3 and 10 May`, `3., 5. und 7. Mai`: the days before the one that has the month. */
const DAYS_BEFORE = String.raw`(?:${DAY}${DAY_END}${AND}){0,6}`
const OF = String.raw`(?: ?- ?| ?/ ?| )?(?:(?:day )?of (?:the )?|de |di |d['’])?`
const OF_YEAR = String.raw`(?:,? ?(?:de |del |of )?(?:${YEAR}|['’]\d{2}(?!\d))|[-/. ]{1,2}${YEAR}|-\d{2}(?!\d))`
const NOT_IN_A_WORD = String.raw`(?<![\p{LC}\p{N}_/.]|[\p{LC}_]-)`
const ENDS = String.raw`(?![\p{LC}\p{N}_]|[./]\p{N}|-\p{L}|-\p{N}{1,4}(?![\p{N}./]))`

/** `3 May 2026`, `3. Mai`, `3rd of May`, `3-May-26`. */
const DAY_MONTH = new RegExp(String.raw`${NOT_IN_A_WORD}${DAYS_BEFORE}${DAY}${DAY_END}${OF}${MONTH}${OF_YEAR}?${ENDS}`, 'giu')
/** `3 set 2026`: these short names are words too, so a year has to stand behind them. */
const DAY_ANY_MONTH = new RegExp(String.raw`${NOT_IN_A_WORD}${DAY}${DAY_END}${OF}${ANY_MONTH}[-/. ]{1,2}(?:de )?${YEAR}${ENDS}`, 'giu')
/** `May 3, 2026`, `May 3rd`, `May 3–10`. */
const MONTH_DAY = new RegExp(String.raw`${NOT_IN_A_WORD}${MONTH} (?:the )?${DAY}(?:st|nd|rd|th)?(?:${AND}(?:${MONTH} )?${DAY}(?:st|nd|rd|th)?){0,4}(?:,? ${YEAR})?(?!%|[:,.]\p{N}| (?:times|people|weeks?|days?|months?|years?|hours?)(?!\p{L}))${ENDS}`, 'giu')
/** `May 2026`, `Mai '26`, and `May to June 2026`. */
const MONTH_YEAR = new RegExp(String.raw`${NOT_IN_A_WORD}${ANY_MONTH}[-/. ]{0,2}(?:de |del |of )?(?:${YEAR}|['’]\d{2}(?!\d))${ENDS}`, 'giu')
const MONTHS_YEAR = new RegExp(String.raw`${NOT_IN_A_WORD}${MONTH}${AND}(?:${MONTH}${AND})?${ANY_MONTH}[-/. ]{0,2}(?:de |del |of )?(?:${YEAR}|['’]\d{2}(?!\d))${ENDS}`, 'giu')
/** `until May`, `Anfang März`: with such a word a month is a time, and nobody of that name. */
const TIME_WORDS = String.raw`in|im|during|throughout|until|till|since|early|mid|late|last|next|(?:end|middle|beginning|start) of|seit|bis|ab|anfang|mitte|ende|letzten|n[äa]chsten|diesen|vergangenen|kommenden|en|depuis|jusqu['’]en|d[ée]but|mi|fin|desde|hasta|finales de|principios de|entro|fino a|fine|inizio|vanaf|sinds|begin|eind|do|od|w|pod koniec|em|at[ée]`
const MONTH_ALONE = new RegExp(String.raw`(?<=(?<![\p{L}\p{N}])(?:${TIME_WORDS})[ -])${WHOLE_MONTH}(?:${AND}${WHOLE_MONTH})?(?![\p{L}\p{N}_]|-\p{L})`, 'giu')

/** `third of May`, `der dritte Mai 2026`. */
const IN_WORDS = new RegExp(String.raw`(?<![\p{L}\p{N}_-])${ORDINALS} (?:of |de )?${WHOLE_MONTH}(?:,? (?:de )?${YEAR})?${ENDS}`, 'giu')

const ISO = String.raw`${YEAR}(?:-\d{1,2}-|/\d{1,2}/|\.\d{1,2}\.)\d{1,2}(?!\d)`
const IN_NUMBERS = String.raw`\d{1,2}(?:\. ?\d{1,2}\. ?|/\d{1,2}/|-\d{1,2}-)(?:${YEAR}|\d{2}(?!\d))`
/** `2026-05-03`, `03.05.2026`, `3.–10.5.2026`, `3.5.–10.5.2026`, `5/3/26`. */
const NUMBERS = new RegExp(String.raw`${NOT_IN_A_WORD}(?:${ISO}|(?:\d{1,2}\.(?:\d{1,2}\.)?(?: ?- ?| (?:bis(?: zum)?|und|a|au|al|do) ))?${IN_NUMBERS})(?:(?=T\d{2}:?\d{2})|${ENDS})`, 'giu')
/** `2026年5月3日`, `5月3日`. */
const IN_CHINESE = new RegExp(String.raw`(?<!\p{N})(?:(?:19|20)\d{2} ?年 ?(?:\d{1,2} ?月(?: ?\d{1,2} ?[日号號])?)|\d{1,2} ?月 ?\d{1,2} ?[日号號])`, 'gu')
/** `3.5.` and `3/5` are a day only behind a word that says so, and `05/2026` could be the number of a file. */
const NO_YEAR = new RegExp(String.raw`${NOT_IN_A_WORD}(?:\d{1,2}\. ?\d{1,2}\.(?: ?- ?\d{1,2}\. ?\d{1,2}\.)?(?! ?\p{N})|\d{1,2}/\d{1,2}(?!\p{N}))(?![\p{LC}_%/]|-\p{N})`, 'giu')
const MONTH_IN_NUMBERS = new RegExp(String.raw`${NOT_IN_A_WORD}(?:(?:0[1-9]|1[0-2])/${YEAR}|${YEAR}-(?:0[1-9]|1[0-2]))(?![\p{LC}\p{N}_/-]|\.\p{N})`, 'giu')
/** `20260503`, as programs write it. */
const COMPACT = /(?<![\p{L}\p{N}_./-])(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:(?=T\d{4,6}Z?(?![\p{L}\p{N}]))|(?![\p{L}\p{N}_]|[./-]\d))/gu

const WEEKDAY = String.raw`(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|satur?)(?:day)?|(?:sonn|mon|diens|donners|frei|sams)tag|mittwoch|sonnabend|mo|di|mi|do|fr|sa|so|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|lunes|martes|mi[ée]rcoles|jueves|viernes|s[áa]bado|domingo`
/** What stands before a day of which only the numbers are written. */
const BEFORE_DAY = new RegExp(String.raw`(?<!\p{L})(?:on|as of|by|until|till|from|since|due|before|after|dated|for|starting|am|vom|bis(?: zum)?|ab|seit|den|dem|der|zum|nach|vor|von|sp[äa]testens|le|du|au|depuis|el|al|desde|hasta|il|dal|op|vanaf|sinds|dnia|od|do|${WEEKDAY})[.,:]?[ \n]{1,2}$`, 'iu')
const AND_ANOTHER = /^(?: ?, ?| ?- ?)?(?: ?(?:and|or|und|oder|bis|sowie|et|y|e) (?:am |on |den )?)?$/iu
/** `on 3/4 of the cases`, `by 1/2 inch`. */
const A_PART = /^\s?(?:of\s|der\s|des\s|["”″]|inch|cup|mile|full|voll)/iu
const DAY_FIELD = /(?<!\p{L})(?:dat(?:e|um|a|ums)|dates|day|tag|deadline|due|frist|f[äa]llig\w*|termin\w*|fecha\w*|d[íi]a|jour|dagtekening|created|updated|modified|expir\w*|g[üu]ltig\w*|valid\w*|ablauf\w*|start|end|beginn?|ende|since|until|seit|bis|von|from|to|month|monat|mois|mes|period|zeitraum|eintritt\w*|hired|joined|entlassung\w*|aufnahme\w*|admission|admitted|discharged?|visit|besuch)(?!\p{Ll})/giu
const NOTHING_BUT_SIGNS = /^[\s"'*_:=(|-]*$/u
const NO_DAY = /(?<!\p{L})(?:v|versi[oó]n\w*|vers?\.?|releases?|build|firmware|section|chapter|kapitel|abschnitt|absatz|punkt|ziffer|nr\.?|nummer|number|no\.?|art(?:ikel|icle)?\.?|§{1,2}|seite|page|abb(?:ildung)?\.?|fig(?:ure)?\.?|tab(?:elle|le)?\.?|part|teil|artikelnummer|model|modell|typ|type|serie|series|bun|node|python|java|php|ruby|postgres\w*|windows|ios|android|chrome|firefox)[\s=:"'`(-]*$/iu

/** The words that are a name or another word too, and small they are no month of an English or German text: `it may 3 times`, `set 2`. */
const NEEDS_LARGE = new Set(['may', 'mar', 'march', 'set', 'out', 'ago', 'dec', 'mars', 'maj', 'mei'])

const isDay = (a: number, b: number): boolean => dayExists(a, b) || dayExists(b, a)
const numbersIn = (text: string): number[] => (text.match(/\d+/g) ?? []).map(Number)
const lineBefore = (text: string, at: number): string => text.slice(Math.max(0, at - 24), at)

/** Whether the numbers of a day can be one, with its day before or behind its month. */
function isInCalendar(written: string): boolean {
  const all = numbersIn(written)
  const three = /^\d{4}/.test(written) ? all.slice(0, 3) : all.slice(-3)
  const [a, b, c] = three as [number, number, number]
  return /^\d{4}/.test(written) ? dayExists(c, b) : isDay(a, b)
}
/** `1.3.10` and `3.5.26` can be versions: two digits of a year say enough only where each part has two, or a word stands before them. */
const isShortYear = (written: string): boolean => /^\d{1,2}\D.*(?<!\d)\d{2}$/.test(written) && !/(?<!\d)\d{2}[./-] ?\d{2}[./-] ?\d{2}$/.test(written) && !written.includes('/')

export function* findDates(text: string, beside: Beside, out: Found): Generator<void, void> {
  const has = /\d/.test(text)
  const add = (match: RegExpExecArray): void => out('date', match.index, match.index + match[0].length, match[0])
  /** `it may 3 times`: a month, written small, needs a year or the way of a language that writes it so. */
  const addNamed = (match: RegExpExecArray): void => {
    const words = match[0].match(/\p{L}{3,}/gu) ?? []
    const small = words.find((word) => NEEDS_LARGE.has(word.toLowerCase()) && word === word.toLowerCase())
    if (small !== undefined && !new RegExp(YEAR).test(match[0]) && !/^\d{1,2}(?:\.|er|st|nd|rd|th)? /.test(match[0])) return
    add(match)
  }
  yield* each(
    has ? eachMatch(text, DAY_MONTH, addNamed) : null, has ? eachMatch(text, DAY_ANY_MONTH, add) : null, has ? eachMatch(text, MONTH_DAY, addNamed) : null, has ? eachMatch(text, MONTH_YEAR, add) : null, has ? eachMatch(text, MONTHS_YEAR, add) : null,
    eachMatch(text, MONTH_ALONE, (match) => {
      // `in march order`, `you may, in may cases`
      if (!/^(?:may|march|mars)$/.test(match[0]) || /(?:until|since|end of|en|fin|d[ée]but|depuis) $/i.test(lineBefore(text, match.index))) add(match)
    }),
    eachMatch(text, IN_WORDS, add),
  )
  if (!has) return
  /** Where the day before ends that has no year, for `am 1.5. und 2.5.` */
  let before = -1
  yield* each(
    eachMatch(text, NUMBERS, (match) => {
      const line = lineBefore(text, match.index)
      if (!isInCalendar(match[0]) || NO_DAY.test(line) || /\p{N}-$/u.test(line) && !/(?:\p{N}{4}|[./]\p{N}{2})-$/u.test(line)) return
      if (isShortYear(match[0]) && !(BEFORE_DAY.test(line) || beside.says(match.index, DAY_FIELD, NOTHING_BUT_SIGNS))) return
      add(match)
    }),
    eachMatch(text, IN_CHINESE, add),
    eachMatch(text, NO_YEAR, (match) => {
      const numbers = numbersIn(match[0])
      if (!isDay(numbers[0]!, numbers[1]!) || (numbers.length === 4 && !isDay(numbers[2]!, numbers[3]!)) || A_PART.test(text.slice(match.index + match[0].length, match.index + match[0].length + 8))) return
      const line = lineBefore(text, match.index)
      if (NO_DAY.test(line) || !(BEFORE_DAY.test(line) || (before !== -1 && AND_ANOTHER.test(text.slice(before, match.index))) || beside.says(match.index, DAY_FIELD, NOTHING_BUT_SIGNS))) return
      add(match)
      before = match.index + match[0].length
    }),
    eachMatch(text, MONTH_IN_NUMBERS, (match) => {
      const line = lineBefore(text, match.index)
      if (BEFORE_DAY.test(line) || /(?<!\p{L})(?:in|im|en|seit|exp\.?)[ :]{1,2}$/iu.test(line) || beside.says(match.index, DAY_FIELD, NOTHING_BUT_SIGNS)) add(match)
    }),
    eachMatch(text, COMPACT, (match) => {
      if (BEFORE_DAY.test(lineBefore(text, match.index)) || /^T\d/.test(text.slice(match.index + 8, match.index + 10)) || beside.says(match.index, DAY_FIELD, NOTHING_BUT_SIGNS)) add(match)
    }),
  )
}

// ── times of the day ────────────────────────────────────────────────────────

const HOUR = String.raw`(?:[01]?\d|2[0-4])`
const HALF = String.raw`(?:[ap]\.m\.|[ap]m)(?!\p{L})`
const ZONE = String.raw`(?:Z(?!\p{L})|[+-]\d{2}:?\d{2}(?!\d)| ?(?:UTC|GMT|MEZ|MESZ|CET|CEST|EST|EDT|PST|PDT|BST)(?!\p{L}))?`
/** `14:30`, `14:30:05.123Z`, `2:30 pm`, `14.30 Uhr`. */
const CLOCK = new RegExp(String.raw`(?<![\p{L}\p{N}_:.,/-]|\p{N}T)(?:${HOUR}:[0-5]\d(?::[0-5]\d(?:[.,]\d{1,9})?)?(?: ?${HALF})?${ZONE}|${HOUR}\.[0-5]\d(?: ?${HALF}| ?(?:uhr|h)(?!\p{L}))|${HOUR} ?${HALF}|(?:[01]\d|2[0-3])[0-5]\d (?:hours|hrs|uhr)(?!\p{L})|${HOUR}(?: ?h ?[0-5]\d| ?(?:uhr|heures|o['’]clock)(?: [0-5]\d(?!\d))?)(?!\p{L})|(?:half past|(?:a )?quarter (?:to|past)) (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|noon|midnight|\d{1,2})(?!\p{L})|(?:halb|viertel (?:vor|nach)) (?:eins|zwei|drei|vier|f[üu]nf|sechs|sieben|acht|neun|zehn|elf|zw[öo]lf|\d{1,2})(?!\p{L}))(?: ?uhr(?!\p{L}))?(?![\p{N}_]|:\p{N}|:[0-9a-f]{2}(?![\p{L}\p{N}]))`, 'giu')
/** Behind the day of a program: `2026-05-03T14:30:00Z`. */
const CLOCK_OF_PROGRAM = new RegExp(String.raw`(?<=\d{2}-?\d{2}-?\d{2}T)(?:${HOUR}:[0-5]\d(?::[0-5]\d(?:[.,]\d{1,9})?)?|[0-2]\d[0-5]\d(?:[0-5]\d)?)${ZONE}(?![\p{L}\p{N}])`, 'gu')
/** `Uhrzeit: 1830`, `"time": "0915"`. */
const CLOCK_ALONE = /(?<![\p{L}\p{N}_.:/-])(?:[01]\d|2[0-3])[0-5]\d(?![\p{L}\p{N}_%:/-]|[.,]\p{N})/gu
const TIME_FIELD = /(?<!\p{L})(?:time|uhrzeit|zeit|heure|hora|ora|tijd|godzina)(?!\p{Ll})/giu
/** `a screen with 16:10`, `they won 12:10`, `scale 1:50`. */
const NO_CLOCK = /(?<!\p{L})(?:ratio|scale|score|aspect|ma[ßs]+stab|verh[äa]ltnis|seitenverh[äa]ltnis|won|lost|gewann(?:en)?|verlor(?:en)?|gewonnen|ergebnis|spiel|odds|quote|mix(?: it)?|mischung|matthew|matth[äa]us|mark|markus|luke|lukas|john|johannes|psalm|genesis|port|line|zeile)[^\p{L}\p{N}\n]{1,3}(?:of |von |with |mit |is |ist )?$/iu
const NO_CLOCK_BEHIND = /^\s?(?:min(?:ute[ns]?)?|hours?|hrs?|std|stunden?|minuten|sek(?:unden)?|sec(?:onds?)?|ratio|format|scale|screen|bildschirm|mix(?:ture)?|verd[üu]nn\p{L}*|mischen|gemischt|(?:with |in |mit )?(?:water|wasser))(?!\p{L})/iu

export const findTimes = (text: string, beside: Beside, out: Found): Rest => {
  const add = (match: RegExpExecArray): void => out('time', match.index, match.index + match[0].length, match[0])
  return joined(
    eachMatch(text, CLOCK, (match) => {
      const end = match.index + match[0].length
      if (NO_CLOCK.test(text.slice(Math.max(0, match.index - 28), match.index)) || (/^\d+[:.]\d+(?::\d+)?$/.test(match[0]) && NO_CLOCK_BEHIND.test(text.slice(end, end + 12)))) return
      add(match)
    }),
    eachMatch(text, CLOCK_OF_PROGRAM, add),
    text.search(TIME_FIELD) === -1 ? null : eachMatch(text, CLOCK_ALONE, (match) => {
      if (beside.says(match.index, TIME_FIELD, NOTHING_BUT_SIGNS)) add(match)
    }),
  )
}

// ── ages ────────────────────────────────────────────────────────────────────

const ONES_EN = 'one|two|three|four|five|six|seven|eight|nine'
const ONES_DE = 'ein|eine?s|zwei|drei|vier|f[üu]nf|sechs|sieben|acht|neun'
const TENS_DE = 'zwanzig|drei(?:ß|ss)ig|vierzig|f[üu]nfzig|sechzig|siebzig|achtzig|neunzig'
const IN_LETTERS = String.raw`(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[ -](?:${ONES_EN}))?|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|${ONES_EN}|(?:(?:${ONES_DE})und)?(?:${TENS_DE})|zehn|elf|zw[öo]lf|dreizehn|vierzehn|f[üu]nfzehn|sechzehn|siebzehn|achtzehn|neunzehn|${ONES_DE})`
const NUMBER = String.raw`(?:(?:1[01]|[1-9])?\d(?:[.,]5|½)?|${IN_LETTERS})`
/** `42 years old`, `a 42-year-old`, `6 Monate alt`, `ein 42-jähriger`, `42 jaar oud`, `42-letni`: with `old` it is an age in every sentence. */
const OLD = new RegExp(String.raw`(?<![\p{L}\p{N}_.,/-])(?:${NUMBER}-?(?: ?- ?| (?:to|bis|and|und|or|oder) ))?${NUMBER}(?:[ -]{1,2}(?:years?|yrs?|months?|weeks?)[ -]{1,2}(?:old|of age)|[ ]?(?:y/o|yo)(?!\p{L})|[ -]?(?:Jahre|Monate|Wochen|Tage) (?:alt|jung)|[ -]?j[äa]hrige?[rnms]?|[ -]?(?:Jahren|J\.)(?= alt)| ans d['’][âa]ge| años de edad| anni d['’]et[àa]| anos de idade| jaar oud|[ -]?jarige?| lat(?:a)?(?= (?:ma|mia))|[ -]?letni(?:a|ego|emu|ej)?)(?![\p{L}\p{N}])`, 'giu')
/** `aged 42`, `age: 42`, `im Alter von 42 Jahren`, `âgé de 42 ans`, `tiene 42 años`: the word before it says it. */
const AGE_WORDS = String.raw`(?:(?:(?<=(?:my|your|his|her|their|['’]s) )age,|(?:your age|how old are you|(?:ihr|dein) alter|wie alt (?:sind sie|bist du))\?)(?= [1-9]\d?(?:[.,;)\n]|$))|at the age of|age of|aged?|age groups?|altersgruppen?|(?:age|alter) (?:is|was|ist|war)|(?:i am|i['’]m|you are|he is|he['’]s|she is|she['’]s|ich bin|du bist|er ist|sie ist)(?= [1-9]\d(?:[.,;!?)]|$| and | und ))|turn(?:s|ed|ing)?|(?:im )?alter(?: von)?|mit(?= ${NUMBER} jahren(?!\p{L}| (?:\p{L}*(?:garantie|laufzeit|erfahrung|praxis|haft|bindung|gew[äa]hr\p{L}*|miete|vertrag|verz[öo]gerung|abstand|versp[äa]tung|zinsen|rabatt)|berufs\p{L}*|sp[äa]ter|dazwischen)(?!\p{L})))|(?:wurde|wird|werde|ist|bin|war)(?= ${NUMBER} jahre?(?:[.,!?;]|$))|[âa]g[ée]e?s?(?: de)?|[àa] l['’][âa]ge de|a(?= ${NUMBER} ans)|(?:tiene|ten[íi]a|cumpl(?:e|i[óo])|con)(?= ${NUMBER} años)|(?:a la )?edad(?: de)?|(?:ha|aveva|compie|all['’]et[àa] di|et[àa](?: di)?)(?= ${NUMBER} anni)|et[àa]|leeftijd|(?:op )?leeftijd van|wiek|(?:ma|miała?|w wieku)(?= ${NUMBER} lata?)|idade(?: de)?|(?:tem|tinha)(?= ${NUMBER} anos))`
const AGED = new RegExp(String.raw`(?<![\p{L}\p{N}_-])${AGE_WORDS}["'’*]{0,2}\s?[:=]?\s{0,2}["']?(?<![\p{L}\p{N}])(${NUMBER}(?:(?: ?- ?| (?:to|bis|and|und) )${NUMBER})?(?:\s(?:years?|jahren?|monaten?|ans|años|anni|jaar|lata?|anos))?)(?![\p{L}\p{N}_%/]|[.,:]\p{N}|\s?(?:%|°|percent|prozent|euro?s?|dollars?|€|\$|pounds?|points?|heads|pages?|degrees?|grad|times|mal)(?!\p{L}))`, 'giu')
/** `in her forties`, `Mitte vierzig`, `Ende 50`. */
const DECADE = /(?<=(?<!\p{L})(?:his|her|their|my|your) (?:early |mid[- ]?|late )?)(?:teens|twenties|thirties|forties|fifties|sixties|seventies|eighties|nineties|[2-9]0['’]?s)(?!\p{L})|(?<=(?<!\p{L})(?:ist|bin|war|sind|sei) )(?:anfang|mitte|ende) (?:zwanzig|drei(?:ß|ss)ig|vierzig|f[üu]nfzig|sechzig|siebzig|achtzig|neunzig|[2-9]0)(?![\p{L}\p{N}])/giu
const AGE_FIELD = /(?<!\p{L})(?:age|alter|[âa]ge|edad|et[àa]|leeftijd|wiek|idade)(?!\p{Ll})/giu
const AGE_ALONE = /(?<![\p{L}\p{N}_.,/-])(?:1[01]\d|[1-9]?\d)(?![\p{L}\p{N}_%/-]|[.,]\p{N})/gu

export function* findAges(text: string, beside: Beside, out: Found): Generator<void, void> {
  const add = (match: RegExpExecArray): void => out('age', match.index, match.index + match[0].length, match[0])
  yield* each(eachMatch(text, OLD, add), eachMatch(text, AGED, (match) => out('age', match.index + match[0].length - match[1]!.length, match.index + match[0].length, match[1]!)), eachMatch(text, DECADE, add))
  if (text.search(AGE_FIELD) === -1) return
  yield* each(eachMatch(text, AGE_ALONE, (match) => {
    if (beside.says(match.index, AGE_FIELD, NOTHING_BUT_SIGNS)) add(match)
  }))
}

function* each(...all: Rest[]): Generator<void, void> {
  for (const rest of all) if (rest) yield* rest
}
const joined = (...all: Rest[]): Rest => (all.some((rest) => rest !== null) ? each(...all) : null)

/** What each kind looks like, for a text that is still being written (`settled.ts`). */
export const DAY_PATTERNS: ReadonlyArray<{ kind: ContentShape; pattern: RegExp }> = [
  ...[DAY_MONTH, DAY_ANY_MONTH, MONTH_DAY, MONTH_YEAR, MONTHS_YEAR, MONTH_ALONE, IN_WORDS, NUMBERS, IN_CHINESE, NO_YEAR, MONTH_IN_NUMBERS, COMPACT].map((pattern) => ({ kind: 'date' as const, pattern })),
  ...[CLOCK, CLOCK_OF_PROGRAM, CLOCK_ALONE].map((pattern) => ({ kind: 'time' as const, pattern })),
  ...[OLD, AGED, DECADE, AGE_ALONE].map((pattern) => ({ kind: 'age' as const, pattern })),
]
/** Whether the name of a field says that its value is a day or an age. */
export const saysDay = (words: string): boolean => [DAY_FIELD, TIME_FIELD, AGE_FIELD].some((one) => words.search(one) !== -1)
