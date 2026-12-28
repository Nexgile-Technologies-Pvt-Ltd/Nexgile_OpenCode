/** The `work_item_run` that a route is about: a run's rights are those of its project (`registerCloudRunResolver`). */
import type { ResourceRef } from '../authz/authorize.ts'

export const runResource = (i: { params: { orgId: string; runId: string } }): ResourceRef => ({ type: 'work_item_run', id: i.params.runId, orgId: i.params.orgId })
