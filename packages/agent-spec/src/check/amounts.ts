/** Amounts of money that a file says without an expression, and that read as a thousand: a limit, a budget, the ends of a field (../expr/thousands.ts). */
import { likeThousands } from '../expr/index.ts'
import type { PackageExprProblem } from '../places/index.ts'
import { filePath, PART_NAMES, type AgentPackage, type ProblemPath } from '../schema/index.ts'

const AMOUNTS = ['max', 'amount', 'minimum', 'maximum'] as const
/** What is compared with a schema already: the values of a step and of a row. */
const VALUES: ReadonlySet<string> = new Set(['with', 'then', 'otherwise'])

export function amountsLikeThousand(pkg: Partial<AgentPackage>): PackageExprProblem[] {
  const found: PackageExprProblem[] = []
  const look = (file: string, value: unknown, path: ProblemPath): void => {
    if (typeof value !== 'object' || value === null) return
    if ('currency' in value && typeof value.currency === 'string') {
      for (const name of AMOUNTS) {
        const amount = (value as Record<string, unknown>)[name]
        const message = typeof amount === 'string' ? likeThousands(amount, value.currency) : null
        if (message) found.push({ code: 'like_thousands', severity: 'warning', file, path: [...path, name], message, from: 0, to: 0 })
      }
    }
    for (const [name, inner] of Object.entries(value)) if (!VALUES.has(name)) look(file, inner, [...path, Array.isArray(value) ? Number(name) : name])
  }
  for (const part of PART_NAMES) {
    // the cases of a test are what a business system sends
    if (part === 'tests' || part === 'policies' || part === 'skills') continue
    const { [part]: files } = pkg
    if (part === 'manifest' || part === 'connections' || part === 'models') look(filePath(part), files, [])
    else for (const [id, file] of Object.entries(files ?? {})) look(filePath(part, id), file, [])
  }
  return found
}
