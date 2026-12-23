/** The checks that the requests of platform-api's `code-index` service share (code-index.ts, code-uses.ts, code-reach.ts, code-settings.ts, code-flags.ts, code-unused.ts, code-jobs.ts). */

/** An input check's refusal. `code` is one of the first three `CodeIndexErrorCode`s. */
export class CodeIndexRequestError extends Error {
  constructor(readonly code: 'unknown_repository' | 'invalid_commit' | 'invalid_argument', message: string) {
    super(message)
    this.name = 'CodeIndexRequestError'
  }
}

export function record(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CodeIndexRequestError('invalid_argument', 'The request must be an object.')
  return raw as Record<string, unknown>
}

/** The repository named exactly as one of the connected ones; nothing is built from any other value. */
export function repositoryOf(value: unknown, repositories: readonly string[]): string {
  if (typeof value !== 'string' || !repositories.includes(value)) {
    throw new CodeIndexRequestError('unknown_repository', 'The repository is not connected to this workspace.')
  }
  return value
}

export function wholeNumber(value: unknown, name: string, min: number, max: number, fallback: number): number {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new CodeIndexRequestError('invalid_argument', `${name} must be a whole number from ${min} to ${max}.`)
  }
  return value
}

/** A text of a request: one line, at most `max` characters; undefined when absent. */
export function line(value: unknown, name: string, max: number): string | undefined {
  if (value === undefined) return undefined
  // eslint-disable-next-line no-control-regex
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new CodeIndexRequestError('invalid_argument', `${name} must be one line of 1 to ${max} characters.`)
  }
  return value.trim()
}

/** A list of names of a request, each once: 1 to `names` of them, each one line, with at most `allChars` characters together. */
export function namesOf(value: unknown, limits: { names: number; nameChars: number; allChars: number }): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > limits.names) {
    throw new CodeIndexRequestError('invalid_argument', `names must be a list of 1 to ${limits.names} names.`)
  }
  const names = [...new Set(value.map(name => line(name ?? null, 'Each of names', limits.nameChars)!))]
  if (names.reduce((sum, name) => sum + name.length, 0) > limits.allChars) {
    throw new CodeIndexRequestError('invalid_argument', `names must have at most ${limits.allChars} characters together.`)
  }
  return names
}
