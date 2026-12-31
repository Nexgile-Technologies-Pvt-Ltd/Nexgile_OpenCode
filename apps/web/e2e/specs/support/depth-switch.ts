/**
 * Whether the depth of Specs (`specs.full_depth`) is on for the organisation of a test. A test of something that is there either way asks this
 * where the two ways say different things, so that it holds before and after the switch is on for everybody (WLK-5).
 */
import { clientOf, type SpecsTeam } from './specs-fixtures.ts'

export async function isInDepth(team: SpecsTeam): Promise<boolean> {
  return (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags['specs.full_depth'] === true
}
