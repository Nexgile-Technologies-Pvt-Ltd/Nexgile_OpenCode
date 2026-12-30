/** What the parts of the made-up Salesforce have in common: a refusal in its form, an answer, and a record. */
import type { Answer } from '../core.ts'
import type { Value } from './soql.ts'

export type Row = Map<string, Value>
export class No extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly more: { fields?: string[]; output?: unknown; headers?: Record<string, string> } = {}) {
    super(message)
  }
}
export const json = (status: number, body: unknown, headers: Record<string, string> = {}): Answer => ({ status, headers, body })
export const DOCS = 'https://developer.salesforce.com/docs'
