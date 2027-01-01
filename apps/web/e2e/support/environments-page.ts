/** The page of environments (docs/cloud/environments.md) for the browser tests: the platform's answers, put in, for states that a real build passes in a moment. */
import type { Page, Route } from '@playwright/test'
import type { EnvironmentBuildDetails, EnvironmentBuildView, EnvironmentComparison, EnvironmentReading, EnvironmentView, EnvironmentWorkspaces } from '@nexgile/platform-client'
import { details, step } from '../../src/settings/__tests__/environments-fixtures'
import type { TestOrg } from './fixtures.ts'

export const FILES: EnvironmentReading['files'] = [
  { repository: 'acme/shop-demo', path: '.nexgile/environment.yaml', text: 'from: .devcontainer\npackages: [libvips]\nsteps: [npm ci]\ncheck: npm test -- --run smoke\nrebuild: nightly\nsecrets: [NPM_TOKEN]\n' },
  { repository: 'acme/shop-demo', path: '.devcontainer/devcontainer.json', text: '{ "hostRequirements": { "cpus": 4 } }\n' },
]
export const reading: EnvironmentReading = {
  name: null, files: FILES, notes: [{ file: '.devcontainer/devcontainer.json', field: 'hostRequirements', state: 'not_understood', code: 'unknown' }], problems: [],
  packages: [], features: [], variables: [], secrets: ['NPM_TOKEN'], ports: [],
}

export interface Answers {
  items: EnvironmentView[]
  mayManage?: boolean
  supported?: boolean
  versions?: EnvironmentBuildView[]
  build?(environmentId: string, number: number): EnvironmentBuildDetails
  /** The lines of the first step, when they are not the two that a good build has. */
  log?: readonly string[]
  compare?(from: number, to: number): EnvironmentComparison
  workspaces?: EnvironmentWorkspaces
}

/**
 * The platform's answers of this page, put in: states that a real build passes in a moment or reaches once in a thousand times. It gives back
 * each request that would change something; `change` answers those.
 */
export async function answerWith(page: Page, org: TestOrg, answers: Answers, change: (route: Route, path: string) => Promise<void> = route => route.abort()): Promise<string[]> {
  const asked: string[] = []
  const root = `/api/v1/orgs/${org.id}/environments`
  await page.route(url => url.pathname.startsWith(root), async (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const path = pathname.slice(root.length)
    if (route.request().method() !== 'GET') {
      asked.push(`${route.request().method()} ${path} ${route.request().postData() ?? ''}`.trim())
      return change(route, path)
    }
    if (path === '') return route.fulfill({ json: { items: answers.items, mayManage: answers.mayManage ?? true, supported: answers.supported ?? true } })
    const [, id = '', kind, number, log] = path.split('/')
    const one = answers.items.find(item => item.id === id)
    if (!one) return route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'gone', requestId: 'r' } } })
    if (log) {
      const [after, limit] = [Number(searchParams.get('after') ?? 0), Number(searchParams.get('limit') ?? 1_000)]
      const all = answers.log ?? ['added 1,180 packages in 1m', 'Tests  42 passed']
      const lines = all.slice(after, after + limit).map((text, index) => ({ seq: after + index + 1, step: answers.log ? 0 : Math.min(after + index, 1), at: '2026-12-31T01:01:00.000Z', text }))
      return route.fulfill({ json: { lines, after: after + lines.length, more: after + lines.length < all.length, ended: true } })
    }
    const version = (n: number) => [...(answers.versions ?? []), one.latest, one.used].find(b => b?.number === n)
    if (kind === 'compare') {
      const [from, to] = [Number(searchParams.get('from')), Number(searchParams.get('to'))]
      return route.fulfill({ json: answers.compare?.(from, to) ?? { from: version(from), to: version(to), files: [], packages: null, commits: [] } })
    }
    if (!kind) return route.fulfill({ json: { environment: one, mayManage: true } })
    if (kind === 'workspaces') return route.fulfill({ json: answers.workspaces ?? { items: [], nextCursor: null, others: one.workspaces } })
    if (!number) {
      const all = answers.versions ?? [one.latest, one.used].filter((b, index, list): b is EnvironmentBuildView => b !== null && list.findIndex(other => other?.number === b.number) === index)
      const [from, limit] = [Number(searchParams.get('cursor') ?? 0), Number(searchParams.get('limit') ?? 50)]
      return route.fulfill({ json: { items: all.slice(from, from + limit), nextCursor: from + limit < all.length ? String(from + limit) : null } })
    }
    return route.fulfill({ json: { build: version(Number(number)), details: answers.build?.(id, Number(number)) ?? details({ reading, steps: [step(), step({ kind: 'check', label: 'npm test -- --run smoke', ms: 31_000 })] }) } })
  })
  return asked
}
