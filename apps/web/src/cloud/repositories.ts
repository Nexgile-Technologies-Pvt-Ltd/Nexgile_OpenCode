/** The repositories of an organisation as the pages of Cowork offer them to choose from. */
import type { PlatformClient, Repository } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { repositoryChoices } from '../shell/repository-choices'

const PAGES = 20
export type RepositoryChoice = Pick<Repository, 'id' | 'defaultBranch'> & { name: string }

export async function repositoriesOf(client: Pick<PlatformClient, 'call'>, orgId: string, signal: AbortSignal): Promise<RepositoryChoice[]> {
  const all: Repository[] = []
  for (let cursor: string | undefined, page = 0; page < PAGES; page++) {
    const { items, nextCursor } = await client.call('repositories.list', { params: { orgId }, query: { limit: 100, ...(cursor && { cursor }) } }, { signal })
    all.push(...items)
    if (!nextCursor || nextCursor === cursor) break
    cursor = nextCursor
  }
  return repositoryChoices(all, new Set())
}

/** `shop-demo` of `acme/shop-demo`. */
export const shortName = (fullName: string): string => written(fullName.split('/').at(-1) || fullName)
