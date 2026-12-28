/** CWK-5: the schemas of a film of a cloud run: what a runner may send, and who may call for it. */
import { describe, expect, test } from 'bun:test'
import { CLOUD_RUN_TRY_LIMITS, HANDOFF_ROUTES, ROUTES, RUN_FILM_LIMITS, RUN_VIDEO_SETTING_DEFAULTS, RunVideoSettings } from '@nexgile/platform-client'
import { RUNNER_ROUTES, RunFilmBegin, TRANSFER_PART_BYTES } from '@nexgile/platform-client/internal'

const good = {
  runId: 'r', threadId: 't', round: 1, time: 1, at: '2026-12-03T10:00:00.000Z', width: 1280, height: 720,
  video: { seconds: 72, bytes: 1, sha256: 'a'.repeat(64) },
  pictures: [{ line: 1 }, { extra: 0 }],
  steps: [{ second: 0, did: 'open', what: '/basket' }],
}
const fits = (o: Record<string, unknown>) => RunFilmBegin.safeParse({ ...good, ...o }).success

describe('a film', () => {
  test('has room for a picture of each line and each extra of a try, and comes in a few parts', () => {
    expect<number>(RUN_FILM_LIMITS.pictures).toBe(CLOUD_RUN_TRY_LIMITS.lines + CLOUD_RUN_TRY_LIMITS.extras)
    expect(RUN_FILM_LIMITS.videoBytes / TRANSFER_PART_BYTES).toBeLessThanOrEqual(10)
  })

  test('what a runner may say of it', () => {
    expect(fits({})).toBe(true)
    const { video: _, ...withoutVideo } = good
    expect(RunFilmBegin.safeParse(withoutVideo).success).toBe(true)
    expect(fits({ pictures: [], steps: [] })).toBe(true)
    for (const o of [
      { round: 0 }, { time: 0 }, { at: 'yesterday' }, { width: 0 }, { more: 1 }, { video: { ...good.video, bytes: RUN_FILM_LIMITS.videoBytes + 1 } }, { video: { ...good.video, sha256: 'A'.repeat(64) } }, { video: { ...good.video, seconds: -1 } },
      { pictures: [{}] }, { pictures: [{ line: 1, extra: 0 }] }, { pictures: [{ line: 0 }] }, { pictures: Array.from({ length: 24 }, () => ({ line: 1 })) }, { steps: [{ second: 1, did: 'kill' }] },
    ]) expect([o, fits(o)]).toEqual([o, false])
  })

  test('its routes: a runner sends it with its session; who watches it has a session, but for the one picture that a Git host fetches', () => {
    for (const id of ['runner.runFilms.begin', 'runner.runFilms.picture', 'runner.runFilms.part', 'runner.runFilms.complete'] as const) expect(RUNNER_ROUTES[id].path).toStartWith('/internal/v1/runner/run-films')
    for (const id of ['specs.cloudRuns.film', 'specs.cloudRuns.filmVideo', 'specs.cloudRuns.filmPicture', 'specs.cloudRuns.find'] as const) expect([id, HANDOFF_ROUTES[id].auth, HANDOFF_ROUTES[id].method]).toEqual([id, 'session', 'GET'])
    expect(HANDOFF_ROUTES['specs.cloudRuns.publicPicture'].auth).toBe('public')
    expect(Object.values(ROUTES).filter((r) => r.auth === 'public' && r.path.startsWith('/api/v1/orgs/:orgId/cloud-runs'))).toEqual([])
  })

  test('a project keeps videos for 1 to 365 days, 90 when nobody said', () => {
    expect(RunVideoSettings.parse(RUN_VIDEO_SETTING_DEFAULTS)).toEqual({ days: 90, pictureInPullRequest: true })
    for (const days of [1, 365]) expect(RunVideoSettings.safeParse({ days, pictureInPullRequest: false }).success).toBe(true)
    for (const days of [0, 366, 1.5, '9']) expect(RunVideoSettings.safeParse({ days, pictureInPullRequest: false }).success).toBe(false)
  })
})
