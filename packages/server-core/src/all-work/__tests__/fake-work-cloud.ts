/** The routes of the list of all work (CLI-8) of a made-up Nexgile Cloud, for the tests of the computer's side and of the desktop app. */
import { ALL_WORK_ROUTES, AllWorkAnswerRequest, AllWorkList, AllWorkQuery } from '@nexgile/platform-client'
import type { WorkEntry } from '@nexgile/shared/all-work/types'

export const entry = (id: string, more: Partial<WorkEntry> = {}): WorkEntry => ({
  kind: 'chat', id, project: null, title: `Chat ${id}`, state: 'finished', isWaiting: false, isInTurn: false, ask: null, doing: null, result: null, repository: null, folder: null, branch: null,
  costUsd: 0, pullRequest: null, isClosed: false, startedAt: '2026-12-31T08:00:00.000Z', changedAt: '2026-12-31T09:00:00.000Z', ...more,
})
export const asks = (id: string): WorkEntry => entry(id, { state: 'waits', isWaiting: true, isInTurn: true, ask: { id: 'a1', kind: 'approve', does: 'run', text: 'npm test', reason: null } })

/** Nexgile Cloud with one organisation and one workspace, as strict as the real one. */
export class FakeWorkCloud {
  entries: WorkEntry[] = []
  isOn = true
  isReachable = true
  answers: Array<Record<string, unknown>> = []
  /** What it says to an answer instead of taking it. */
  refuses: { status: number; code: string; reason?: string } | null = null
  asked: string[] = []
  /** Whether a bearer token is one of a sign-in that is still good. */
  accepts = (token: string): boolean => token === 'token-1'

  constructor(readonly orgId = '01a2273d-97a2-7000-9e62-918f72541c91', readonly workspace = { id: '01a2273d-97a2-7000-9e62-918f72541c92', name: 'shop' }) {}

  readonly fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init)
    const url = new URL(request.url)
    this.asked.push(`${request.method} ${url.pathname}`)
    if (!this.isReachable) throw new TypeError('fetch failed')
    const say = (status: number, body: unknown) => Response.json(body, { status })
    const no = (status: number, code: string, reason?: string) => say(status, { error: { code, message: code, requestId: 'r1', ...(reason ? { details: { reason } } : {}) } })
    if (!this.accepts(request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '')) return no(401, 'unauthenticated')
    const path = (id: keyof typeof ALL_WORK_ROUTES) => ALL_WORK_ROUTES[id].path.replace(':orgId', this.orgId).replace(':workspaceId', this.workspace.id)
    if (!this.isOn) return no(403, 'feature_disabled')
    const at = url.pathname.replace(/^\/api\/v1/, '')
    const isAt = (id: keyof typeof ALL_WORK_ROUTES) => request.method === ALL_WORK_ROUTES[id].method && at === path(id).replace(/^\/api\/v1/, '')
    if (isAt('allWork.list')) {
      const { words } = AllWorkQuery.parse(Object.fromEntries(url.searchParams))
      const entries = this.entries.filter(({ title }) => !words || title.includes(words))
      return say(200, AllWorkList.parse({
        cursor: 'c1', isWhole: true, hasMore: false, workspaces: [{ ...this.workspace, isAwake: true, mayApprove: true, mayStart: true }], entries: entries.map(one => ({ ...one, workspaceId: this.workspace.id })), gone: [],
      }))
    }
    if (isAt('allWork.waiting')) return say(200, { waiting: this.entries.filter(({ isWaiting }) => isWaiting).length })
    if (isAt('allWork.answer')) {
      if (this.refuses) return no(this.refuses.status, this.refuses.code, this.refuses.reason)
      this.answers.push(AllWorkAnswerRequest.parse(await request.json()))
      return say(200, { result: 'taken' })
    }
    return no(404, 'not_found')
  }) as typeof fetch
}
