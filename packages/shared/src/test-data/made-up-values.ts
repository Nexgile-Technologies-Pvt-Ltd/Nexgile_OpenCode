/**
 * Values that look like those of people and belong to nobody: mail addresses of the reserved domain `example.test`, telephone
 * numbers of the ranges that are kept free for films and examples, and account numbers of a bank that does not exist, with a
 * right check number so that a program accepts them.
 */

/** Where chance comes from: `Chance` for rows that can be made again, a secure source for what stands in for a real value. */
export interface MadeChance {
  below(n: number): number;
  between(from: number, to: number): number;
  pick<T>(list: readonly T[]): T;
}

export const FIRST_NAMES = ['Ada', 'Ben', 'Carla', 'Dario', 'Elif', 'Finn', 'Greta', 'Hugo', 'Ines', 'Jonas', 'Kira', 'Leon', 'Mira', 'Nils', 'Olga', 'Paul', 'Rosa', 'Samir', 'Tilda', 'Uwe', 'Vera', 'Willem', 'Yara', 'Zeno'] as const;
export const LAST_NAMES = ['Ahornbach', 'Birkental', 'Cedarfield', 'Distelhof', 'Elmridge', 'Farnwald', 'Ginsterberg', 'Hazelbrook', 'Ilexmoor', 'Junipergate', 'Kiefernau', 'Lindenholt', 'Mossbridge', 'Nettlecombe', 'Oakhollow', 'Pappelfeld', 'Quittenried', 'Rowanstead', 'Sanddornweg', 'Tannengrund', 'Ulmenried', 'Veilchental', 'Willowmere', 'Zypressenau'] as const;
export const CITIES = ['Altbrücken', 'Eastwick Sands', 'Grünhafen', 'Lakemoor', 'Neustadt am See', 'Northfold', 'Sonnenried', 'Stonebridge', 'Talheim Süd', 'Westermoor'] as const;
export const STREETS = ['Ahornweg', 'Bridge Lane', 'Gartenstraße', 'Hill Road', 'Lindenallee', 'Mill Street', 'Seeweg', 'Station Road'] as const;

const digits = (chance: MadeChance, count: number) => Array.from({ length: count }, () => chance.below(10)).join('');

export const madeName = (chance: MadeChance): string => `${chance.pick(FIRST_NAMES)} ${chance.pick(LAST_NAMES)}`;
export const madeCity = (chance: MadeChance): string => chance.pick(CITIES);
export const madeStreet = (chance: MadeChance): string => `${chance.pick(STREETS)} ${chance.between(1, 199)}`;
export const madePostcode = (chance: MadeChance): string => digits(chance, 5);
/** The numbers that the German network agency keeps for films: 030 23125 000 to 999. */
export const madePhone = (chance: MadeChance): string => `+49 30 23125${digits(chance, 3)}`;

/** The name as a mail address writes it, and `row` so that no two are the same. */
export function madeEmail(name: string, row: number): string {
  const plain = name.replaceAll('ß', 'ss').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
  return `${plain || 'person'}.${row}@example.test`;
}

/** The two check digits of an account number (ISO 7064, mod 97-10). */
export function ibanCheck(country: string, rest: string): string {
  let left = 0;
  for (const sign of `${rest}${country}00`.toUpperCase()) for (const digit of /\d/.test(sign) ? sign : String(sign.charCodeAt(0) - 55)) left = (left * 10 + Number(digit)) % 97;
  return String(98 - left).padStart(2, '0');
}

/** A bank code of zeros is given to no bank. */
export function madeIban(chance: MadeChance): string {
  const rest = `00000000${digits(chance, 10)}`;
  return `DE${ibanCheck('DE', rest)}${rest}`;
}
