/**
 * SPC-12's schemas and routes: the settings body a client may send, and the four routes' shapes.
 */
import { describe, expect, test } from 'bun:test'
import { PR_SYNC_SETTING_DEFAULTS, PrSyncSettings, ROUTES, SPECS_PRS_ROUTES, UpdateProjectSettingsBody } from '@nexgile/platform-client'

describe('pull request settings', () => {
  test('the defaults move items, set Done on merge and post no comment', () => {
    expect(PR_SYNC_SETTING_DEFAULTS).toEqual({ moveItems: true, doneOnMerge: true, commentOnPr: false })
    expect(PrSyncSettings.parse(PR_SYNC_SETTING_DEFAULTS)).toEqual(PR_SYNC_SETTING_DEFAULTS)
  })

  test('a change names at least one switch, as a boolean, and nothing else', () => {
    expect(UpdateProjectSettingsBody.parse({ prSync: { commentOnPr: true } })).toEqual({ prSync: { commentOnPr: true } })
    expect(UpdateProjectSettingsBody.parse({ prSync: { moveItems: false, doneOnMerge: false } })).toEqual({ prSync: { moveItems: false, doneOnMerge: false } })
    // CWK-5: the videos of runs on the same route
    expect(UpdateProjectSettingsBody.parse({ runVideos: { days: 30 } })).toEqual({ runVideos: { days: 30 } })
    expect(UpdateProjectSettingsBody.parse({ prSync: { moveItems: true }, runVideos: { pictureInPullRequest: false } })).toEqual({ prSync: { moveItems: true }, runVideos: { pictureInPullRequest: false } })
    for (const body of [{}, { prSync: {} }, { runVideos: {} }, { runVideos: { days: 0 } }, { runVideos: { days: 366 } }, { runVideos: { days: 30, more: 1 } }, { prSync: { commentOnPr: true }, runVideos: {} }, { prSync: { moveItems: 'yes' } }, { prSync: { moveItems: 1 } }, { prSync: { other: true } }, { prSync: { commentOnPr: true }, other: true }]) {
      expect({ body, ok: UpdateProjectSettingsBody.safeParse(body).success }).toEqual({ body, ok: false })
    }
  })
})

describe('pull request routes', () => {
  test('four organisation routes of a session, in the route table; the re-scan is a 202 that keeps its answer for a retried key', () => {
    expect(Object.keys(SPECS_PRS_ROUTES).sort()).toEqual(['specs.projects.settings', 'specs.projects.updateSettings', 'specs.repositories.rescan', 'specs.workItems.pullRequests'])
    for (const r of Object.values(SPECS_PRS_ROUTES)) {
      expect(ROUTES[r.id]).toBe(r)
      expect({ id: r.id, scope: r.scope, auth: r.auth, org: r.path.startsWith('/api/v1/orgs/:orgId/') }).toEqual({ id: r.id, scope: 'org', auth: 'session', org: true })
    }
    const rescan = SPECS_PRS_ROUTES['specs.repositories.rescan']
    expect({ method: rescan.method, status: rescan.status, idempotency: rescan.idempotency }).toEqual({ method: 'POST', status: 202, idempotency: 'supported' })
  })
})
