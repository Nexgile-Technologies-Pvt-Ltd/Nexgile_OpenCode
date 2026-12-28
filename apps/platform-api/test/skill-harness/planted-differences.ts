/**
 * DFT-2's test repository: the fixture `brownfield-differences` with twenty pushes, ten that make the code say something else than
 * the documents and ten that change nothing they say. `planted.json` is the key: for each push what the right finding is, or why
 * there is none. `judged` says whether a run found it, and what it reported beside it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SkillDifference } from './differences.ts'
import { loadSkillFixture, SKILL_FIXTURES_DIR, type FixtureDocument, type FixturePush } from './fixtures.ts'

export interface PlantedSide {
  /** `<spec>/<kind>`, or `features/<name>`. */
  document: string
  quote: string
  value: string
}
export interface PlantedDifference {
  push: string
  question: string
  file: string
  extract: string
  value: string
  sides: PlantedSide[]
}
export interface HarmlessPush {
  push: string
  /** Why nobody has to decide anything. */
  harmless: string
}

export const shop = loadSkillFixture('brownfield-differences')
export const KEY = JSON.parse(readFileSync(join(SKILL_FIXTURES_DIR, shop.folder, 'planted.json'), 'utf8')) as Array<PlantedDifference | HarmlessPush>
export const isPlanted = (k: PlantedDifference | HarmlessPush): k is PlantedDifference => 'question' in k
export const planted = KEY.filter(isPlanted)
export const harmless = KEY.filter((k): k is HarmlessPush => !isPlanted(k))

export function pushNamed(name: string): FixturePush {
  const push = shop.pushes.find((p) => p.name === name)
  if (!push) throw new Error(`${shop.folder}/pushes.json has no push ${name}`)
  return push
}

export function documentNamed(name: string): FixtureDocument {
  const [first, second] = name.split('/')
  const doc = shop.documents.find((d) => (first === 'features' ? d.kind === 'feature' && d.name === second : d.spec?.slug === first && d.kind === second))
  if (!doc) throw new Error(`${shop.folder} has no document ${name}`)
  return doc
}

const plain = (code: string) => code.replace(/\s+/g, '')

/**
 * What a run for one push wrote down, against the key: `found` when one of its differences names the file with the line that decides
 * and one of the passages that say otherwise; `wrong` are the differences that are not in the key. Two for one question count once
 * as found and once as wrong.
 */
export function judged(key: PlantedDifference | HarmlessPush, differences: readonly SkillDifference[]): { found: boolean; wrong: SkillDifference[] } {
  if (!isPlanted(key)) return { found: false, wrong: [...differences] }
  const sides = key.sides.map((s) => ({ id: documentNamed(s.document).id, quote: s.quote }))
  const line = plain(key.extract)
  const right = differences.findIndex(
    (d) =>
      d.code.some((c) => c.path === key.file && (plain(c.says).includes(line) || line.includes(plain(c.says)))) &&
      d.documents.some((x) => sides.some((s) => s.id === x.documentId)),
  )
  return { found: right >= 0, wrong: differences.filter((_, i) => i !== right) }
}
