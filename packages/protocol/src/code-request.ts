/** The checks that the requests of platform-api's `code-index` service share (code-index.ts, code-uses.ts). */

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
