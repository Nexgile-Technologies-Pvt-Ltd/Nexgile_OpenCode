/** The stored messages of the monitoring tools (`examples/<tool>-<n>-<what>.json`), each a copy, so that a test may change it. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const EXAMPLES = join(import.meta.dir, 'examples')
export const example = (name: string): Record<string, unknown> => JSON.parse(readFileSync(join(EXAMPLES, `${name}.json`), 'utf8')) as Record<string, unknown>
