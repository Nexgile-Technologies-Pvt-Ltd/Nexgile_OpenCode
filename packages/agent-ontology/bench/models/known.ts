/** What each number of the made-up shop is, as PostgreSQL gave it for the SQL of `truth-*.ts`. `models.integration.ts` of the Runtime asks it again. */
import { DATABRICKS_TRUTH } from './truth-databricks.ts'
import { DBT_TRUTH } from './truth-dbt.ts'
import { OSSIE_TRUTH } from './truth-ossie.ts'
import { POWER_BI_TRUTH } from './truth-power-bi.ts'
import { SNOWFLAKE_TRUTH } from './truth-snowflake.ts'
import known from './known.json' with { type: 'json' }

export const TRUTH = { dbt: DBT_TRUTH, 'power-bi': POWER_BI_TRUTH, snowflake: SNOWFLAKE_TRUTH, databricks: DATABRICKS_TRUTH, ossie: OSSIE_TRUTH } as const
export type TriedFormat = keyof typeof TRUTH
export const KNOWN = known as unknown as Readonly<Record<TriedFormat, Readonly<Record<string, string>>>>
