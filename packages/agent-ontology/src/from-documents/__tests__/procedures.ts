/** The ten made-up procedures of `bench/procedures` for the tests. */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import type { WrittenDocument } from '../document.ts'

const FOLDER = join(import.meta.dir, '../../../bench/procedures')

export interface RightRule { rule: string; quote: string; bounds?: string[]; who?: string }
export interface Procedure {
  name: string
  title: string
  language: 'de' | 'en'
  files: string[]
  rules: RightRule[]
  contradictions: { about: string; quotes: [string, string] }[]
  gaps: { code: string; why: string; quote: string }[]
  unclear?: string[]
  not_a_rule?: string[]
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
