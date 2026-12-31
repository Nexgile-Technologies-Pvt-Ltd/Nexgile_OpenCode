/** Letters of made-up customers, as many as a test wants (EVA-6): each is about something of its own, and in each stand the name, the address and the numbers of somebody. */

const THINGS = ['lamp', 'chair', 'kettle', 'mirror', 'shelf', 'carpet', 'heater', 'blanket', 'drawer', 'curtain', 'toaster', 'bicycle', 'suitcase', 'umbrella', 'pillow', 'ladder']
const TROUBLES = [
  'came in the wrong colour', 'has a broken corner', 'came without its screws', 'is too small for the room', 'makes a loud noise', 'has a scratch on its side', 'smells of paint', 'came twice', 'fell apart', 'does not stand straight', 'came without instructions', 'is not the one in the catalogue', 'has a loose handle',
  'lost its paint', 'came to a neighbour',
]
const FIRST = ['Annegret', 'Björn', 'Chiara', 'Detlef', 'Ewelina', 'Fatma', 'Gökhan', 'Henrike', 'Ioannis', 'Jadwiga', 'Kerstin', 'Lorenzo', 'Mireille', 'Nadezhda', 'Olufemi', 'Priyanka', 'Quirin', 'Roswitha', 'Siobhan', 'Tadeusz']
const LAST = ['Vollmöller', 'Abendschein', 'Castellani', 'Dombrowski', 'Eichelberger', 'Fitzgibbon', 'Grzegorczyk', 'Hollenbach', 'Iannopoulos', 'Jankowiak', 'Kowalczyk', 'Lindenthal', 'Mazzarella', 'Nikolaidis', 'Obermayer', 'Papadakis', 'Quintanilla', 'Rosenkranz', 'Szymanski', 'Trautmann']
const plain = (text: string): string => text.toLowerCase().replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('ä', 'ae').normalize('NFKD').replace(/\p{M}/gu, '')

export interface LetterOf {
  letter: string
  /** What stands in it of a real person. */
  real: string[]
}
/** `about`: which thing with which trouble. Two with the same number are the same case, with other names. `who`: which customer. Up to 240 cases and 400 customers. `namesOther`: with the number of another customer. */
export function letterOf(about: number, who: number, namesOther = false): LetterOf {
  const [first, last] = [FIRST[who % FIRST.length]!, LAST[(who + Math.floor(who / FIRST.length)) % LAST.length]!]
  const box = `${plain(first)}.${plain(last)}@post-${plain(last)}.example`
  const phone = `+49 17${who % 10} ${String(5_550_000 + who * 7).padStart(7, '0')}`
  const customer = `K-${40_321 + who * 13}`
  const iban = ibanOf(who)
  const [thing, trouble] = [THINGS[about % THINGS.length]!, TROUBLES[Math.floor(about / THINGS.length) % TROUBLES.length]!]
  // which nothing in the letter and no field of this case says to be a number of somebody
  const other = namesOther ? [`K-${60_001 + who * 17}`] : []
  return {
    letter: `Good morning, my name is ${first} ${last}, ${box}, call me at ${phone}. My customer number is ${customer}. The ${thing} ${trouble}.${other.map((one) => ` It stood in one box with that of ${one}.`).join('')} Pay it back to ${iban}, please. Kind regards, ${first} ${last}`,
    real: [first, last, box, phone, customer, iban, plain(last), ...other],
  }
}

/** With the check digits that belong to it, so that whoever looks for one finds it. */
function ibanOf(who: number): string {
  const account = `37040044${String(532_013_000 + who * 11).padStart(10, '0')}`
  const rest = BigInt(`${account}131400`) % 97n
  return `DE${String(98n - rest).padStart(2, '0')}${account}`.replace(/(.{4})(?=.)/g, '$1 ')
}
