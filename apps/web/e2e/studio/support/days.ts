/** Time that a test does not wait for (GRD-1): a report about days needs some that are over. */
import { platformScript } from '../../support/admin.ts'
import type { StudioOrg } from './studio.ts'

/** As if the versions of the content rules had been signed, and the Runtimes had been connected, so many days ago. */
export const longAgo = (org: StudioOrg, days: number): Promise<string> => platformScript(['-e', `
  const v = ${JSON.stringify({ org: org.id, days })}
  const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })
  await sql.begin(async (tx) => {
    await tx\`select set_config('app.current_org_id', \${v.org}, true)\`
    const signed = await tx\`update studio_content_rules set signed_at = signed_at - \${v.days} * interval '1 day', approved_at = approved_at - \${v.days} * interval '1 day' where org_id = \${v.org} and signed_at is not null returning id\`
    const known = await tx\`update studio_runtime_areas set known_since = known_since - \${v.days} * interval '1 day' where org_id = \${v.org} returning runtime_id\`
    if (signed.length === 0 || known.length === 0) throw new Error('nothing was moved')
  })
  await sql.end()
`])
