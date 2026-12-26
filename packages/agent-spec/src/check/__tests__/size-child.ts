/** Checks a package with many large files that each have a mistake, and says where they are. `size.test.ts` looks at how much memory that takes. */
import { resolve } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { checkPackage } from '../index.ts'

const files = new Map(filesOf(resolve(import.meta.dir, '../../../fixtures/v1/refund')))
const encoder = new TextEncoder()
for (let one = 0; one < 30; one++) {
  const steps = Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, title: 'Wait', kind: 'wait', for: '1m', ...(i > 0 && { after: Array.from({ length: i }, (_, k) => `s${k}`) }), ...(i === 0 && { when: '${input.nobody} == 1' }) }))
  files.set(`workflows/w${one}.yaml`, encoder.encode(JSON.stringify({ id: `w${one}`, title: `Large ${one}`, time_zone: 'Europe/Berlin', case: { key: '${run.id}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { type: 'object', properties: {} }, deadline: '30d', steps })))
}
const { errors, findings } = checkPackage(files)
console.log(JSON.stringify({ errors, lines: findings.filter(({ line }) => line === 1).length }))
