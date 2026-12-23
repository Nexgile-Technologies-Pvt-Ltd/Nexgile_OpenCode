/** SCP-9 test data: the organisation's templates and what became of a repository started from one. */
import type { ConnectedRepositoryCreation, RepositoryCreation, RepositoryOwnerChoice, RepositoryTemplate, RepositoryTemplateList } from '@nexgile/platform-client'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const GITHUB = id(901)
export const GITHUB_OTHER = id(902)
export const GITLAB = id(903)

export const githubOwner: RepositoryOwnerChoice = { installationId: GITHUB, provider: 'github', host: 'github.com', owner: 'acme' }
export const otherOwner: RepositoryOwnerChoice = { installationId: GITHUB_OTHER, provider: 'github', host: 'github.com', owner: 'acme-labs' }
export const gitlabOwner: RepositoryOwnerChoice = { installationId: GITLAB, provider: 'gitlab', host: 'gitlab.test', owner: 'acme/shop' }

export const template = (over: Partial<RepositoryTemplate> = {}): RepositoryTemplate => ({
  id: id(911), installationId: GITHUB, provider: 'github', host: 'github.com', fullName: 'acme/service-template', url: 'https://github.com/acme/service-template',
  purpose: 'Web services with an API', usableBy: 'project_admins', mayUse: true, revision: 1, updatedAt: '2026-12-01T10:00:00.000Z', ...over,
})
export const gitlabTemplate = template({ id: id(912), installationId: GITLAB, provider: 'gitlab', host: 'gitlab.test', fullName: 'acme/shop/base', url: 'https://gitlab.test/acme/shop/base' })
export const list = (over: Partial<RepositoryTemplateList> = {}): RepositoryTemplateList => ({ enabled: true, items: [template(), gitlabTemplate], nameRule: null, owners: [githubOwner, otherOwner, gitlabOwner], mayManage: false, ...over })

export const creation = (over: Partial<RepositoryCreation> = {}): RepositoryCreation => ({
  id: id(921), templateName: 'acme/service-template', provider: 'github', host: 'github.com', fullName: 'acme/shop-orders', url: 'https://github.com/acme/shop-orders', description: 'Orders',
  createUrl: 'https://github.com/new?template_owner=acme&template_name=service-template&owner=acme&name=shop-orders', filled: true, accessUrl: null,
  createdBy: { id: id(1), name: 'Olivia Owner' }, createdAt: '2026-12-01T10:00:00.000Z', ...over,
})
export const gitlabCreation = creation({
  templateName: 'acme/shop/base', provider: 'gitlab', host: 'gitlab.test', fullName: 'acme/shop/apps/orders', url: 'https://gitlab.test/acme/shop/apps/orders', createUrl: 'https://gitlab.test/projects/new', filled: false,
})
export const connected = (over: Partial<ConnectedRepositoryCreation> = {}): ConnectedRepositoryCreation => ({
  repository: { id: id(931), fullName: 'acme/shop-orders' } as ConnectedRepositoryCreation['repository'],
  defaultBranch: 'main', protected: true, fromTemplate: true, workItem: { id: id(941), key: 'SHOP-1' }, export: { state: 'started', exportId: id(951) }, ...over,
})
