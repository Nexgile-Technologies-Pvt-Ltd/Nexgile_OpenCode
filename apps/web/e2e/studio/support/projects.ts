/** Projects of Studio for the browser tests: the examples of the package format, and workflows that a test makes up. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { APIRequestContext } from '@playwright/test'
import { stringify } from 'yaml'
import type { StudioProject } from '@nexgile/platform-client'
import { REPO_ROOT } from '../../support/people.ts'
import { platformClient } from '../../support/platform.ts'
import type { StudioOrg } from './studio.ts'

export interface TextFile {
  path: string
  content: string
}

/** The files of an example of the package format (packages/agent-spec/fixtures/v1). */
export function example(name: 'refund' | 'everything'): TextFile[] {
  const folder = join(REPO_ROOT, 'packages/agent-spec/fixtures/v1', name)
  return readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map((entry) => {
    const path = join(entry.parentPath, entry.name)
    return { path: relative(folder, path).split(sep).join('/'), content: readFileSync(path, 'utf8') }
  })
}

export const workflow = (id: string, title: string, value: object): TextFile => ({ path: `workflows/${id}.yaml`, content: stringify({ id, title, ...value }) })

export const makeProject = (request: APIRequestContext, org: StudioOrg, title: string, files: TextFile[]): Promise<StudioProject> =>
  platformClient(request).call('studio.projects.create', { params: { orgId: org.id }, body: { title, files } })

/** The address of a project's page, as `studioProjectPath` of apps/web/src/studio/paths.ts makes it. */
export const projectPath = (org: StudioOrg, project: { id: string }, query: Record<string, string> = {}): string => {
  const search = new URLSearchParams(query).toString()
  return `/o/${org.slug}/studio/projects/${project.id}${search && `?${search}`}`
}
