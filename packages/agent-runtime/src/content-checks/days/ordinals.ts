/** The days of a month in letters: `third`, `dritte`, `dritten`, `premier`. */
const FIRST_EN = 'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth'.split(' ')
const FIRST_DE = 'erste zweite dritte vierte fünfte sechste siebte achte neunte zehnte elfte zwölfte dreizehnte vierzehnte fünfzehnte sechzehnte siebzehnte achtzehnte neunzehnte zwanzigste'.split(' ')
const ONES_DE = 'ein zwei drei vier fünf sechs sieben acht neun'.split(' ')

const EN = [...FIRST_EN, ...FIRST_EN.slice(0, 9).map((one) => `twenty-${one}`), 'thirtieth', 'thirty-first']
const DE = [...FIRST_DE, ...ONES_DE.map((one) => `${one}undzwanzigste`), 'dreißigste', 'einunddreißigste']

const DAYS = new Map([...EN.map((word, i): [string, number] => [word, i + 1]), ...DE.map((word, i): [string, number] => [word, i + 1]), ['premier', 1], ['primero', 1]])
const plain = (word: string): string => word.toLowerCase().replaceAll('ss', 'ß').replace(/fuenf|funf/, 'fünf').replace(/zwoelf|zwolf/, 'zwölf')

/** From 1 to 31. */
export const dayInWords = (word: string): number | undefined => DAYS.get(plain(word)) ?? DAYS.get(plain(word).replace(/[nrms]$/, ''))
/** For the flags `iu`. */
export const ORDINALS = `(?:${[...EN].reverse().join('|')}|premier|primero|(?:${[...DE].reverse().join('|').replaceAll('ü', '(?:ü|ue?)').replaceAll('ö', '(?:ö|oe?)').replaceAll('ß', '(?:ß|ss)')})[nrms]?)`
