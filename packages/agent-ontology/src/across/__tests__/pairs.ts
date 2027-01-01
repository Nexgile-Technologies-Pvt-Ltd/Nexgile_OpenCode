/** Pairs of key columns that somebody made up, each with the rules that are right for it (ONE-2). `right`: what both sides come to, in place of the words of a rule. */
import { chance } from '../shape.ts'
import type { RawKey } from '../tried.ts'

export interface Pair {
  name: string
  lead: RawKey[]
  other: RawKey[]
  /** The common key of a raw key on each side, or null when no rule fits. */
  right: [(key: RawKey) => string, (key: RawKey) => string] | null
  why?: 'few_keys' | 'no_rule' | 'check_digit' | 'joins'
  isKey?: [boolean, boolean]
}

const pad = (n: number | string, length: number) => String(n).padStart(length, '0')
const digits = ([key]: RawKey) => String(Number(key!.replace(/\D/g, '')))
const same = ([key]: RawKey) => key!
/** So many different numbers between two others, without an order that says anything. */
export function numbers(count: number, from: number, to: number, seed = 7): number[] {
  const next = chance(seed)
  const all = new Set<number>()
  while (all.size < count) all.add(from + next(to - from))
  return [...all]
}
const ones = (all: string[]): RawKey[] => all.map((key) => [key])
const hex = (seed: number, count: number): string[] => { const next = chance(seed); return Array.from({ length: count }, () => Array.from({ length: 32 }, () => '0123456789abcdef'[next(16)]!).join('')) }
const withLines = (id: string) => `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`
const letters = (seed: number, count: number, length: number): string[] => { const next = chance(seed); return [...new Set(Array.from({ length: count }, () => Array.from({ length }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[next(32)]!).join('')))] }

const base = numbers(900, 1_200, 98_000)
/** The ERP knows most of them, and some more that the CRM does not know. */
const most = [...base.slice(0, 880), ...numbers(120, 1_200, 98_000, 99)].filter((n, at, all) => all.indexOf(n) === at)
const ids = hex(3, 400)
const codes = letters(11, 600, 7)
const days = numbers(300, 1_000, 9_000).map((n) => new Date(n * 86_400_000).toISOString().slice(0, 10))
const mod10 = (n: number): string => { const sum = [...String(n)].reverse().reduce((total, digit, at) => { const value = Number(digit) * (at % 2 === 0 ? 2 : 1); return total + (value > 9 ? value - 9 : value) }, 0); return String((10 - (sum % 10)) % 10) }

export const PAIRS: Pair[] = [
  { name: 'C-004711 and 0000004711', lead: ones(base.map((n) => `C-${pad(n, 6)}`)), other: ones(most.map((n) => pad(n, 10))), right: [digits, digits] },
  { name: 'the same number on both sides', lead: ones(base.map(String)), other: ones(most.map(String)), right: [same, same] },
  { name: 'C-004711 on both sides', lead: ones(base.map((n) => `C-${pad(n, 6)}`)), other: ones(most.map((n) => `C-${pad(n, 6)}`)), right: [same, same] },
  { name: 'a number and zeros in front', lead: ones(base.map(String)), other: ones(most.map((n) => pad(n, 8))), right: [digits, digits] },
  { name: 'c4711 in the support system', lead: ones(base.map((n) => `C-${pad(n, 6)}`)), other: ones(most.map((n) => `c${n}`)), right: [digits, digits] },
  { name: 'a country in front of the number', lead: ones(base.map(String)), other: ones(most.map((n, at) => `${['DE', 'AT', 'CH', 'FR', 'IT', 'NL', 'PL'][at % 7]}-${n}`)), right: [digits, digits] },
  { name: 'a location behind a line', lead: ones(base.map((n) => `${n}-01`)), other: ones(most.map(String)), right: [([key]) => key!.split('-')[0]!, same] },
  { name: 'locations of many kinds behind a slash', lead: ones(base.map((n, at) => `${n}/${['HAM', 'B', 'MUC2', 'ZRH'][at % 4]}`)), other: ones(most.map(String)), right: [([key]) => key!.split('/')[0]!, same] },
  { name: 'a number out of a spreadsheet', lead: ones(base.map((n) => `${n}.0`)), other: ones(most.map(String)), right: [([key]) => key!.split('.')[0]!, same] },
  { name: 'UUIDs with and without lines', lead: ones(ids.map(withLines)), other: ones(ids.slice(0, 380)), right: [([key]) => key!.replaceAll('-', ''), same] },
  { name: 'UUIDs in capitals and small letters', lead: ones(ids.map(withLines)), other: ones(ids.slice(20).map((id) => withLines(id).toUpperCase())), right: [([key]) => key!.toUpperCase(), same] },
  { name: 'UUIDs in capitals and without lines', lead: ones(ids.map(withLines)), other: ones(ids.slice(20).map((id) => id.toUpperCase())), right: [([key]) => key!.toUpperCase().replaceAll('-', ''), same] },
  { name: 'days with and without lines', lead: ones(days), other: ones(days.slice(0, 280).map((day) => day.replaceAll('-', ''))), right: [([key]) => key!.replaceAll('-', ''), same] },
  { name: 'codes in capitals and small letters', lead: ones(codes), other: ones(codes.slice(0, 550).map((code) => code.toLowerCase())), right: [same, ([key]) => key!.toUpperCase()] },
  { name: 'codes with lines in the middle', lead: ones(codes.map((code) => `${code.slice(0, 3)}-${code.slice(3)}`)), other: ones(codes.slice(0, 550)), right: [([key]) => key!.replace('-', ''), same] },
  { name: 'a key out of two columns and one of one', lead: base.map((n, at) => [String(1_000 + (at % 3) * 1_000), String(n)]), other: ones(most.slice(0, 880).map((n, at) => `${1_000 + (at % 3) * 1_000}-${n}`)), right: [([company, n]) => `${company}-${n}`, same] },
  { name: 'two columns, and the other one has them the other way round', lead: base.map((n, at) => [['DE', 'AT', 'FR'][at % 3]!, String(n)]), other: ones(most.slice(0, 880).map((n, at) => `${n}/${['DE', 'AT', 'FR'][at % 3]}`)), right: [([country, n]) => `${n}/${country}`, same] },
  { name: 'a client in front that is the same in all rows', lead: base.map((n) => ['100', pad(n, 10)]), other: ones(most.map((n) => `C-${pad(n, 6)}`)), right: [([, n]) => digits([n!]), digits] },
  { name: 'nearly every key is empty', lead: [...Array.from({ length: 9_000 }, (): RawKey => [null]), ...Array.from({ length: 900 }, (): RawKey => ['  ']), ...ones(base.slice(0, 100).map((n) => `C-${pad(n, 6)}`))], other: ones(most.map((n) => pad(n, 10))), right: [digits, digits], isKey: [false, true] },
  { name: 'zeros in front that mean something', lead: ones(['007', '7', '08', '8', '0815', '815', '011', '11', '042', '42', '0100', '100'].concat(numbers(200, 2_000, 9_000).map(String))), other: ones(['007', '7', '08', '8', '0815', '815', '011', '11', '042', '42'].concat(numbers(200, 2_000, 9_000).slice(0, 180).map(String))), right: [same, same] },
  { name: 'zeros in front that mean something, and the other side has lost them', lead: ones(['007', '7', '08', '8', '0815', '815', '011', '11', '042', '42'].concat(numbers(200, 20, 9_000).map((n) => pad(n, 5)))), other: ones(['7', '8', '815', '11', '42'].concat(numbers(200, 20, 9_000).slice(0, 180).map(String))), right: null, why: 'joins' },
  { name: 'a check digit at the end', lead: ones(base.map((n) => `${n}${mod10(n)}`)), other: ones(most.map(String)), right: null, why: 'check_digit' },
  { name: 'orders and nothing that they could be', lead: ones(numbers(900, 1_000_000, 9_000_000, 5).map((n) => `SO-${n}`)), other: ones(numbers(900, 1_000_000, 9_000_000, 77).map(String)), right: null, why: 'no_rule' },
  { name: 'codes of two systems that do not know each other', lead: ones(letters(5, 500, 6)), other: ones(letters(6, 500, 6)), right: null, why: 'no_rule' },
  { name: 'three keys only', lead: ones(['C-1', 'C-2', 'C-3']), other: ones(['1', '2', '3']), right: null, why: 'few_keys' },
]
