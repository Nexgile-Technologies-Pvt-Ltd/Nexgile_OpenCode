/**
 * The table in the guide with every database, index, model and check of texts: tried how, when and with which version (RDY-4). It is made of
 * `packages/agent-runtime/src/proof/tried.json`, which `connection:prove` writes. `bun run connection:table` writes it again, and `--check` only looks.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { sayDay } from '@nexgile/agent-connectors/proof'
import { KIND_WORDS, PROOF_KINDS, type ProofKind, type Tried, TRIED, triedOf } from '../../../packages/agent-runtime/src/proof/index.ts'
import { CLOUD_CHECKS, titleOfCheck } from './cloud-checks.ts'
import { DATABASES, titleOfDatabase } from './databases.ts'
import { INDEXES, titleOfIndex } from './indexes.ts'
import { MODELS, titleOfModel } from './models.ts'

export const GUIDE = 'docs/agents/check-a-connection.md'
const [BEGIN, END] = ['<!-- tried -->', '<!-- end of tried -->']
const ALL: Readonly<Record<ProofKind, Array<[system: string, title: string]>>> = {
  database: DATABASES.map((one) => [one, titleOfDatabase(one)]), index: INDEXES.map((one) => [one, titleOfIndex(one)]),
  model: MODELS.map((one) => [one, titleOfModel(one)]), 'cloud-check': CLOUD_CHECKS.map((one) => [one, titleOfCheck(one)]),
}
const HOW: Readonly<Record<Tried['with'], string>> = { real_account: 'a real account', program: 'the program itself', made_up: 'a made-up copy' }

export function tableOf(all: readonly Tried[]): string {
  const lines = ['| What | Kind | Tried with | On | Version | Worked | Not tried |', '|---|---|---|---|---|---|---|']
  for (const kind of PROOF_KINDS) {
    for (const [system, title] of ALL[kind].toSorted(([, a], [, b]) => (a < b ? -1 : 1))) {
      const tried = triedOf(kind, system, all)
      lines.push(`| ${title} | ${KIND_WORDS[kind]} | ${tried ? `${HOW[tried.with]} | ${sayDay(tried.on)} | ${tried.version ?? 'it has none'} | ${tried.works} | ${tried.without.length}` : 'nothing yet | | | |'} |`)
    }
  }
  return lines.join('\n')
}
export function withTable(guide: string, all: readonly Tried[]): string {
  const [from, to] = [guide.indexOf(BEGIN), guide.indexOf(END)]
  if (from < 0 || to < from) throw new Error(`${GUIDE} has no place for the table: "${BEGIN}" and "${END}".`)
  return `${guide.slice(0, from + BEGIN.length)}\n${tableOf(all)}\n${guide.slice(to)}`
}

if (import.meta.main) {
  const path = join(resolve(import.meta.dirname, '../../..'), GUIDE)
  const now = readFileSync(path, 'utf8')
  const next = withTable(now, TRIED)
  if (process.argv.includes('--check')) {
    if (now !== next) {
      console.error(`The table in ${GUIDE} is not what packages/agent-runtime/src/proof/tried.json says. Run "bun run connection:table".`)
      process.exit(1)
    }
  } else writeFileSync(path, next)
}
