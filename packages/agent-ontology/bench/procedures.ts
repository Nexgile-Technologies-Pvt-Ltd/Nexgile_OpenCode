/** The ten made-up procedures of `bench/procedures` with the lists of their right rules, for the tests and for the measured run (ONT-4). */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import type { WrittenDocument } from '../src/from-documents/index.ts'

const FOLDER = join(import.meta.dir, 'procedures')

export interface RightRule {
  rule: string
  /** A sentence of the text, or the part of it that holds the rule. */
  quote: string
  /** The limits in it: `at_most 100 EUR`, `more 3`. */
  bounds?: string[]
  /** The role that decides. */
  who?: string
}
/** What a person wrote about a procedure before any code or model read it. */
export interface RightList {
  rules: RightRule[]
  contradictions?: { about: string; quotes: [string, string] }[]
  gaps?: { code: string; why: string; quote: string }[]
  /** Sentences that a word such as "usually" keeps from being a rule. */
  unclear?: string[]
  /** Sentences that must never become one. */
  not_a_rule?: string[]
  /** Steps, small duties and repetitions: a draft may hold them, and nobody has to find them. */
  also?: string[]
}
export interface Procedure extends RightList {
  name: string
  title: string
  language: 'de' | 'en'
  files: string[]
  contradictions: NonNullable<RightList['contradictions']>
  gaps: NonNullable<RightList['gaps']>
  documents: WrittenDocument[]
}

export const read = (file: string): WrittenDocument => ({ name: file, text: readFileSync(join(FOLDER, file), 'utf8') })

export const PROCEDURES: Procedure[] = readdirSync(FOLDER)
  .filter((file) => file.endsWith('.yaml'))
  .sort()
  .map((file) => {
    const right = parse(readFileSync(join(FOLDER, file), 'utf8')) as Omit<Procedure, 'name' | 'documents'>
    return { name: file.replace('.yaml', ''), ...right, documents: right.files.map(read) }
  })
export const procedure = (name: string): Procedure => PROCEDURES.find((one) => one.name === name)!
