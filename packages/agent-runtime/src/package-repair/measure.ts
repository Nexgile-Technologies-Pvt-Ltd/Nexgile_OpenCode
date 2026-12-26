/** How good the messages of the check are: a model repairs 50 broken packages, five for each safety code, from the findings alone (PKG-4). */
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { CODES, type CheckCode } from '@nexgile/agent-spec/check'
import { filesWith, SAFETY_EXAMPLES, type Example } from '@nexgile/agent-spec/check/examples'
import { addUp, repairPackage, type Repair, type RepairInput } from './repair.ts'

/** The target of the plan. */
export const TARGET = { repaired: 45, of: 50 }

/** The broken packages. A code of another group can have examples beside them, also ones with only a warning, and then nothing has to be repaired. */
export const BROKEN: readonly Example[] = SAFETY_EXAMPLES.filter(({ code }) => CODES[code as CheckCode].group === 'safety')

export interface Measured extends Repair {
  code: string
  name: string
}

export interface Measurement {
  packages: Measured[]
  repaired: number
  /** Answers of the model, all packages together. */
  calls: number
  costUsd: string | null
  /** The versions that the vendor named. */
  models: string[]
}

export interface MeasureInput extends Pick<RepairInput, 'model' | 'areaId' | 'role' | 'rounds' | 'signal'> {
  /** The good packages, on which the broken ones are based. */
  base: (name: Example['base']) => PackageFiles
  examples?: readonly Example[]
  atOnce?: number
  /** After each package, for somebody who waits. */
  tell?: (one: Measured) => void
}

export async function measureRepairs({ base, examples = BROKEN, atOnce = 5, tell, ...asked }: MeasureInput): Promise<Measurement> {
  const packages: Measured[] = []
  let next = 0
  const work = async () => {
    while (next < examples.length) {
      const at = next++
      const example = examples[at]!
      const one = { code: example.code, name: example.name, ...(await repairPackage({ ...asked, files: filesWith(base(example.base), example, example.changes) })) }
      packages[at] = one
      tell?.(one)
    }
  }
  await Promise.all(Array.from({ length: Math.min(atOnce, examples.length) }, work))
  return {
    packages,
    repaired: packages.filter(({ result }) => result === 'repaired').length,
    calls: packages.reduce((all, { rounds }) => all + rounds, 0),
    costUsd: addUp(packages.map(({ costUsd }) => costUsd)),
    models: [...new Set(packages.flatMap(({ answeredBy }) => answeredBy ?? []))].sort(),
  }
}

/** One package on one line. */
export const sayMeasured = ({ code, name, result, rounds, why }: Measured): string => `${result === 'repaired' ? 'ok    ' : 'FAILED'} ${code} ${name}: ${result === 'repaired' ? `${rounds} round${rounds === 1 ? '' : 's'}` : `${result.replaceAll('_', ' ')} after ${rounds}: ${why.join('; ')}`}`

/** The table for the closing comment: for each code how many were repaired, and in how many rounds. */
export function sayMeasurement({ packages, repaired, calls, costUsd, models }: Measurement): string {
  const codes = [...new Set(packages.map(({ code }) => code))]
  const rows = codes.map((code) => {
    const ofCode = packages.filter((one) => one.code === code)
    const good = ofCode.filter(({ result }) => result === 'repaired')
    return `| \`${code}\` | ${good.length} of ${ofCode.length} | ${good.map(({ rounds }) => rounds).join(', ')} |`
  })
  return [
    '| Code | Repaired | Rounds |',
    '| --- | --- | --- |',
    ...rows,
    '',
    `Repaired: ${repaired} of ${packages.length}. Answers of the model: ${calls}. Cost: ${costUsd === null ? 'not known' : `${costUsd} US dollars`}. Model: ${models.join(', ') || 'none'}.`,
  ].join('\n')
}
