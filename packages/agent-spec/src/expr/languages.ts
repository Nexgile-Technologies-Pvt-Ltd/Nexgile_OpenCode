/**
 * How a language writes numbers and the names of months and days. They stand here, and are not asked of the machine: its own list changes
 * with each version, and an expression gives the same everywhere. A space between three digits is one at which no line breaks.
 */
import { parseExact } from './number.ts'
import { closest } from './problem.ts'

interface Language {
  /** Between three digits, and before the digits after the point. */
  group: string
  point: string
  /** `1234,50` has no sign between its digits here, and `12.345,50` has one. */
  fromFive?: true
  /** Twelve months, twelve short ones, seven days from Monday on, seven short ones. */
  names: string
}

const SPACE = '\u00a0'
const GERMAN = 'Januar Februar März April Mai Juni Juli August September Oktober November Dezember|Jan. Feb. März Apr. Mai Juni Juli Aug. Sept. Okt. Nov. Dez.|Montag Dienstag Mittwoch Donnerstag Freitag Samstag Sonntag|Mo Di Mi Do Fr Sa So'

const LANGUAGES: Readonly<Record<string, Language>> = {
  en: { group: ',', point: '.', names: 'January February March April May June July August September October November December|Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec|Monday Tuesday Wednesday Thursday Friday Saturday Sunday|Mon Tue Wed Thu Fri Sat Sun' },
  de: { group: '.', point: ',', names: GERMAN },
  'de-AT': { group: SPACE, point: ',', names: GERMAN.replace('Januar', 'Jänner').replace('Jan.', 'Jän.').replace('Sept.', 'Sep.') },
  'de-CH': { group: '’', point: '.', names: GERMAN },
  fr: { group: SPACE, point: ',', names: 'janvier février mars avril mai juin juillet août septembre octobre novembre décembre|janv. févr. mars avr. mai juin juil. août sept. oct. nov. déc.|lundi mardi mercredi jeudi vendredi samedi dimanche|lun. mar. mer. jeu. ven. sam. dim.' },
  es: { group: '.', point: ',', fromFive: true, names: 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre|ene feb mar abr may jun jul ago sept oct nov dic|lunes martes miércoles jueves viernes sábado domingo|lun mar mié jue vie sáb dom' },
  it: { group: '.', point: ',', fromFive: true, names: 'gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre|gen feb mar apr mag giu lug ago set ott nov dic|lunedì martedì mercoledì giovedì venerdì sabato domenica|lun mar mer gio ven sab dom' },
  nl: { group: '.', point: ',', names: 'januari februari maart april mei juni juli augustus september oktober november december|jan feb mrt apr mei jun jul aug sep okt nov dec|maandag dinsdag woensdag donderdag vrijdag zaterdag zondag|ma di wo do vr za zo' },
  pl: { group: SPACE, point: ',', fromFive: true, names: 'stycznia lutego marca kwietnia maja czerwca lipca sierpnia września października listopada grudnia|sty lut mar kwi maj cze lip sie wrz paź lis gru|poniedziałek wtorek środa czwartek piątek sobota niedziela|pon. wt. śr. czw. pt. sob. niedz.' },
  pt: { group: '.', point: ',', names: 'janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro|jan. fev. mar. abr. mai. jun. jul. ago. set. out. nov. dez.|segunda-feira terça-feira quarta-feira quinta-feira sexta-feira sábado domingo|seg. ter. qua. qui. sex. sáb. dom.' },
  cs: { group: SPACE, point: ',', names: 'ledna února března dubna května června července srpna září října listopadu prosince|led úno bře dub kvě čvn čvc srp zář říj lis pro|pondělí úterý středa čtvrtek pátek sobota neděle|po út st čt pá so ne' },
  hu: { group: SPACE, point: ',', fromFive: true, names: 'január február március április május június július augusztus szeptember október november december|jan. febr. márc. ápr. máj. jún. júl. aug. szept. okt. nov. dec.|hétfő kedd szerda csütörtök péntek szombat vasárnap|H K Sze Cs P Szo V' },
  ro: { group: '.', point: ',', names: 'ianuarie februarie martie aprilie mai iunie iulie august septembrie octombrie noiembrie decembrie|ian. feb. mar. apr. mai iun. iul. aug. sept. oct. nov. dec.|luni marți miercuri joi vineri sâmbătă duminică|lun. mar. mie. joi vin. sâm. dum.' },
  da: { group: '.', point: ',', names: 'januar februar marts april maj juni juli august september oktober november december|jan. feb. mar. apr. maj jun. jul. aug. sep. okt. nov. dec.|mandag tirsdag onsdag torsdag fredag lørdag søndag|man. tirs. ons. tors. fre. lør. søn.' },
  sv: { group: SPACE, point: ',', names: 'januari februari mars april maj juni juli augusti september oktober november december|jan. feb. mars apr. maj juni juli aug. sep. okt. nov. dec.|måndag tisdag onsdag torsdag fredag lördag söndag|mån tis ons tors fre lör sön' },
  nb: { group: SPACE, point: ',', names: 'januar februar mars april mai juni juli august september oktober november desember|jan. feb. mars apr. mai juni juli aug. sep. okt. nov. des.|mandag tirsdag onsdag torsdag fredag lørdag søndag|man. tir. ons. tor. fre. lør. søn.' },
  fi: { group: SPACE, point: ',', names: 'tammikuuta helmikuuta maaliskuuta huhtikuuta toukokuuta kesäkuuta heinäkuuta elokuuta syyskuuta lokakuuta marraskuuta joulukuuta|tammik. helmik. maalisk. huhtik. toukok. kesäk. heinäk. elok. syysk. lokak. marrask. jouluk.|maanantai tiistai keskiviikko torstai perjantai lauantai sunnuntai|ma ti ke to pe la su' },
  tr: { group: '.', point: ',', names: 'Ocak Şubat Mart Nisan Mayıs Haziran Temmuz Ağustos Eylül Ekim Kasım Aralık|Oca Şub Mar Nis May Haz Tem Ağu Eyl Eki Kas Ara|Pazartesi Salı Çarşamba Perşembe Cuma Cumartesi Pazar|Pzt Sal Çar Per Cum Cmt Paz' },
}

export const LANGUAGE_NAMES: readonly string[] = Object.keys(LANGUAGES)
export const isLanguage = (name: string): boolean => Object.hasOwn(LANGUAGES, name)

/** What was probably meant with a name that is not in the list: `en` for `en-US`. */
export function languageLike(name: string): string | null {
  const main = name.split(/[-_]/)[0]!.toLowerCase()
  return isLanguage(main) ? main : closest(name, LANGUAGE_NAMES)
}

export type NameList = 'months' | 'short months' | 'days' | 'short days'
const LISTS: readonly NameList[] = ['months', 'short months', 'days', 'short days']
export const namesOf = (language: string, list: NameList): string[] => LANGUAGES[language]!.names.split('|')[LISTS.indexOf(list)]!.split(' ')

/** An exact number as text, `1234.50`, in the way of the language: `1.234,50`. */
export function inLanguage(text: string, language: string): string {
  const { group, point, fromFive } = LANGUAGES[language]!
  const [, minus, whole, , after] = /^(-?)(\d+)(\.(\d+))?$/.exec(text)!
  const grouped = whole!.length > (fromFive ? 4 : 3) ? whole!.replace(/\B(?=(\d{3})+$)/g, group) : whole!
  return `${minus}${grouped}${after === undefined ? '' : point + after}`
}

/** The other way: `1.234,50` of the language as `1234.50`, with its places. Null when it is not written like that, such as `1.5` in German. */
export function fromLanguage(text: string, language: string): string | null {
  const { group, point } = LANGUAGES[language]!
  // the kinds of spaces and apostrophes look the same to who writes them
  const written = text.trim().replace(/^[\u2212+]/, (sign) => (sign === '+' ? '' : '-')).replace(/[\u202f ]/g, SPACE).replaceAll("'", '’')
  const [before = '', after, ...more] = written.split(point)
  const [first = '', ...threes] = before.split(group)
  if (more.length > 0 || (after !== undefined && !/^\d+$/.test(after)) || !/^-?\d+$/.test(first) || threes.some((three) => !/^\d{3}$/.test(three))) return null
  const bare = first.replace('-', '')
  if (threes.length > 0 && (bare.length > 3 || bare.startsWith('0'))) return null
  const digits = `${bare}${threes.join('')}`.replace(/^0+(?=\d)/, '')
  const number = `${digits}${after === undefined ? '' : `.${after}`}`
  return parseExact(number) ? `${first.startsWith('-') && /[1-9]/.test(number) ? '-' : ''}${number}` : null
}
