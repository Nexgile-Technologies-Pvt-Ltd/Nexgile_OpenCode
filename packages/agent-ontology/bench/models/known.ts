/** What each number of the made-up shop is, as PostgreSQL gave it for the SQL of `truth-*.ts`. `models.integration.ts` of the Runtime asks it again. */
import { DBT_TRUTH } from './truth-dbt.ts'
import known from './known.json' with { type: 'json' }

export const TRUTH = { dbt: DBT_TRUTH } as const
export type TriedFormat = keyof typeof TRUTH
export const KNOWN = known as unknown as Readonly<Record<TriedFormat, Readonly<Record<string, string>>>>
