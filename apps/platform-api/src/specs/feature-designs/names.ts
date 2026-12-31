/** What the design of a feature is called: as its feature, or with a number when another design of the project has that name. */
import { wholeProject, type OrgTx } from '@nexgile/db'

/** Names that are tried for one design. */
const NAMES = 100
const namesFor = (wanted: string): string[] => [wanted, ...Array.from({ length: NAMES - 1 }, (_, i) => `${wanted.slice(0, 60)}-${i + 2}`)]

/** Whether a design got its name from the feature that is called `feature`. */
export const isNamedAfter = (name: string | null, feature: string | null): boolean => name !== null && feature !== null && namesFor(feature).includes(name)

export const firstFree = (wanted: string, used: ReadonlySet<string>): string => namesFor(wanted).find((name) => !used.has(name)) ?? wanted

/** The names for the design of a feature that no design document of the project has, deleted ones included, the best first. `except`: the design that gets one. */
export async function freeDesignNames(tx: OrgTx, projectId: string, wanted: string, except: string | null = null): Promise<string[]> {
  const names = namesFor(wanted)
  const taken = await wholeProject(tx, () => tx.named('specs.feature_designs.names_taken')<{ name: string }>`
    select name from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'system_design' and spec_id is null and name = any(${`{${names.join(',')}}`}::text[]) and id is distinct from ${except}::uuid`)
  const used = new Set(taken.map((row) => row.name))
  return names.filter((name) => !used.has(name))
}
