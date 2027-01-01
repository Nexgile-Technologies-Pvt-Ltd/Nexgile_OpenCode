/** Projects of Studio for the browser tests: the examples of the package format, and workflows that a test makes up. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { APIRequestContext, Locator } from '@playwright/test'
import { stringify } from 'yaml'
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import { wordsOf } from '@nexgile/agent-spec/files'
import type { StudioProject } from '@nexgile/platform-client'
import { REPO_ROOT } from '../../support/people.ts'
import { platformClient } from '../../support/platform.ts'
import type { StudioOrg } from './studio.ts'

export interface TextFile {
  path: string
  content: string
}

/** The files of an example of the package format (packages/agent-spec/fixtures/v1). */
export const example = (name: 'refund' | 'lamp-help' | 'bills' | 'everything' | 'offer' | 'tasks' | 'orders' | 'bulk-order' | 'notes' | 'deliveries' | 'parcels' | 'incoming-letters' | 'helpdesk' | 'supplier-claims' | 'product-pages' | 'figures' | 'complaints' | 'open-invoices' | 'opening-hours' | 'customs-news' | 'credit-check' | 'new-offer' | 'parts-offer' | 'delays' | 'lending' | 'supplier-portal' | 'closed-tickets' | 'salaries' | 'turnover' | 'data-delivery' | 'small-repair' | 'smallest'): TextFile[] => filesOf('packages/agent-spec/fixtures/v1', name)
/** A package that a real Runtime can run on the made-up business systems. */
export const runnableExample = (name: 'refund' | 'helpdesk'): TextFile[] => filesOf('packages/agent-runtime/examples', name)

function filesOf(...place: string[]): TextFile[] {
  const folder = join(REPO_ROOT, ...place)
  return readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map((entry) => {
    const path = join(entry.parentPath, entry.name)
    return { path: relative(folder, path).split(sep).join('/'), content: wordsOf(new Uint8Array(readFileSync(path))) }
  })
}

export const workflow = (id: string, title: string, value: object): TextFile => ({ path: `workflows/${id}.yaml`, content: stringify({ id, title, ...value }) })

export const makeProject = (request: APIRequestContext, org: StudioOrg, title: string, files: TextFile[]): Promise<StudioProject> =>
  platformClient(request).call('studio.projects.create', { params: { orgId: org.id }, body: { title, files } })

/**
 * Somebody deletes the project while a page of it is open, and the person presses `button`. The page asks by itself every few seconds
 * whether the project is still there: when it hears of it before the press, the button is gone, and what the person sees is the same.
 */
export async function deletedBeforePress(button: Locator, org: StudioOrg, project: { id: string }): Promise<void> {
  await platformClient(button.page().request).call('studio.projects.delete', { params: { orgId: org.id, projectId: project.id } })
  await button.click({ timeout: 10_000 }).catch(() => undefined)
}

/** The address of a project's page, as `studioProjectPath` of apps/web/src/studio/paths.ts makes it. */
export const projectPath = (org: StudioOrg, project: { id: string }, query: Record<string, string> = {}): string => {
  const search = new URLSearchParams(query).toString()
  return `/o/${org.slug}/studio/projects/${project.id}${search && `?${search}`}`
}

/** The files of a ready project of the store, as somebody gets them who begins with it. */
export const readyProject = async (id: Parameters<typeof filesOfReady>[0]): Promise<TextFile[]> => [...(await filesOfReady(id))].map(([path, bytes]) => ({ path, content: wordsOf(bytes) }))
