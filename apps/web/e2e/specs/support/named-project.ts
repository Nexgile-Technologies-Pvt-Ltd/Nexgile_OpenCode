/** A project in which everything has the name that a test gives it, and one page of each kind that shows them. */
import type { Page } from '@playwright/test'
import type { BigProject } from './big-project.ts'
import { showTab } from './side-panel.ts'
import { clientOf, specsPaths } from './specs-fixtures.ts'

/** The person whose name it is: a member of the project with the role of an Admin. */
export const ADA = 'ada.long@names.test'

export type Names = Record<'organisation' | 'person' | 'project' | 'specFolder' | 'spec' | 'feature' | 'design' | 'item' | 'theme' | 'file' | 'folder' | 'automation' | 'message', string>

const headed = (name: string) => `:is(h1, h2):has-text(${JSON.stringify(name.slice(0, 12))})`

/** Gives everything its name, and a message of its own. The key of that message. */
export async function giveNames({ team, project, specs, features, designs, items, files, themes, automationId }: BigProject, names: Names): Promise<string> {
  const client = clientOf(team)
  const org = { orgId: team.orgId }
  const inProject = { ...org, projectId: project.id }
  await client.call('orgs.update', { params: org, body: { name: names.organisation } })
  await clientOf(team, team.people[ADA]!).call('me.update', { body: { displayName: names.person } })
  await client.call('specs.projects.update', { params: inProject, body: { name: names.project } })
  await client.call('specs.specs.update', { params: { ...org, specId: specs[0]!.id }, body: { title: names.spec } })
  await client.call('specs.projectDocs.update', { params: { ...org, documentId: features['saved-basket']!.id }, body: { title: names.feature } })
  await client.call('specs.projectDocs.update', { params: { ...org, documentId: designs['checkout-service']!.id }, body: { title: names.design } })
  await client.call('specs.themes.update', { params: { ...org, themeId: (await client.call('specs.themes.list', { params: inProject, query: {} })).items.find(({ key }) => key === themes[0])!.id }, body: { title: names.theme } })
  const { file } = await client.call('specs.knowledge.get', { params: { ...org, fileId: files[0]! } })
  await client.call('specs.knowledge.update', { params: { ...org, fileId: file.id }, body: { name: names.file } })
  await client.call('specs.knowledge.folders.update', { params: { ...org, folderId: file.folderId! }, body: { name: names.folder } })
  const item = await client.call('specs.workItems.get', { params: { ...org, key: items[9]! } })
  await client.call('specs.workItems.update', { params: { ...org, key: item.key }, body: { version: item.version, title: names.item, assigneeId: team.people[ADA]!.userId } })
  const { folderId } = await client.call('specs.contents.addFolder', { params: inProject, body: { name: names.specFolder } })
  await client.call('specs.contents.move', { params: inProject, body: { entries: [{ kind: 'spec', id: specs[0]!.id }], to: folderId } })
  // What waits for somebody, on the home and in the document
  await clientOf(team, team.people[ADA]!).call('specs.comments.createThread', { params: { ...org, documentId: specs[0]!.documents.find(({ kind }) => kind === 'requirements')!.id }, body: { anchor: { type: 'document' }, body: 'How long does that take?' } })
  await client.call('specs.automations.update', { params: { ...org, automationId }, body: { name: names.automation } })
  return (await client.call('specs.feedback.submit', { params: inProject, body: { title: names.message, body: 'Three weeks, and no word.' } }, { idempotencyKey: `named-${project.id}` })).item.key
}

export interface Place {
  path: string
  /** It is there when the page is. */
  shows: string
  /** What the person opens there. */
  opens?: (page: Page) => Promise<void>
}

/** The places of a project, and one page of each kind behind them. */
export function placesOf({ team, project, specs, items, files, themes, automationId }: BigProject, message: string, names: Names): Record<string, Place> {
  const base = specsPaths.project(team.orgSlug, project.key)
  const document = '[data-spec-editor-content]'
  const spec = `${base}/s/${specs[0]!.slug}/requirements`
  return {
    home: { path: base, shows: '[data-waits], [data-page-title]' },
    specs: { path: `${base}/requirements`, shows: '[data-spec-list-section]' },
    spec: { path: spec, shows: document },
    'the comments of a spec': { path: spec, shows: document, opens: (page) => showTab(page, 'comments') },
    'the connections of a spec': { path: spec, shows: document, opens: (page) => showTab(page, 'connections') },
    'the menu of a spec': { path: spec, shows: document, opens: (page) => page.locator('[data-page-bar-menu]').click() },
    features: { path: `${base}/features`, shows: '[data-feature-tree]' },
    feature: { path: `${base}/features/saved-basket`, shows: document },
    design: { path: `${base}/design`, shows: '[data-map-room], [data-design-map-list]' },
    'design document': { path: `${base}/design/checkout-service`, shows: document },
    'work items': { path: `${base}/items`, shows: '[data-work-list]' },
    'table of work items': { path: `${base}/items?look=table`, shows: '[data-table-region]' },
    board: { path: `${base}/items/board`, shows: '[data-board-region]' },
    'work item': { path: `${base}/items/${items[9]}`, shows: '[data-item-section="purpose"]' },
    tests: { path: `${base}/tests`, shows: '[data-tests-table]' },
    knowledge: { path: `${base}/knowledge`, shows: '.document-tree' },
    'knowledge file': { path: `${base}/knowledge/${files[0]}`, shows: document },
    message: { path: `${base}/feedback/${message}`, shows: headed(names.message) },
    themes: { path: `${base}/feedback/themes`, shows: '[data-themes-list]' },
    theme: { path: `${base}/feedback/themes/${themes[0]}`, shows: headed(names.theme) },
    automations: { path: `${base}/automations`, shows: '[data-automations-home]' },
    automation: { path: `${base}/automations/${automationId}`, shows: '[data-automation-form]' },
    history: { path: `${base}/history`, shows: '[data-history-day]' },
    'settings, members': { path: `${base}/settings/members`, shows: '[data-project-settings]' },
    'all projects': { path: specsPaths.home(team.orgSlug), shows: '[data-project-row], [data-specs-home]' },
    'my work': { path: `${specsPaths.home(team.orgSlug)}/my-work`, shows: 'h1' },
  }
}
