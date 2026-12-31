/**
 * BIG-1: a project with up to 1,000 features in five levels and as many designs, for the pages of a large product
 * (`apps/platform-api/scripts/seed-large-product.ts`: a made-up shop, the same for the same numbers). 1,000 of each take about
 * half a minute.
 */
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { FeatureTreeNode } from '@nexgile/platform-client'
import { REPO_ROOT } from '../../support/people.ts'
import { clientOf, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

export interface LargeProduct {
  key: string
  /** The project's page. */
  home: string
  params: { orgId: string; projectId: string }
}

export async function largeProduct(team: SpecsTeam, key: string, features: number, { designs = features, specs = Math.min(100, Math.floor(features / 10)), shape = 'shop', name = 'Harbour shop' }: { designs?: number; specs?: number; shape?: 'shop' | 'flat' | 'chains' | 'same_words'; name?: string } = {}): Promise<LargeProduct> {
  const { stdout } = await promisify(execFile)(
    'bun',
    ['--env-file=../../infra/.env.local', 'scripts/seed-large-product.ts', '--org', team.orgSlug, '--project', key, '--features', String(features), '--designs', String(designs), '--specs', String(specs), '--shape', shape, '--name', name],
    { cwd: join(REPO_ROOT, 'apps', 'platform-api'), env: { ...process.env, NEXGILE_REPO_ROOT: REPO_ROOT, DATABASE_POOL_MAX: process.env.DATABASE_POOL_MAX ?? '4' }, timeout: 300_000 },
  )
  const { projectId } = JSON.parse(stdout.trim().split('\n').at(-1)!) as { projectId: string }
  return { key, home: specsPaths.project(team.orgSlug, key), params: { orgId: team.orgId, projectId } }
}

/** The tree as the server has it now. */
export const treeNow = async (team: SpecsTeam, { params }: Pick<LargeProduct, 'params'>): Promise<FeatureTreeNode[]> => (await clientOf(team).call('specs.features.tree', { params })).items

/** How many features stand below `id`. */
export function belowOf(tree: readonly Pick<FeatureTreeNode, 'id' | 'parentId'>[], id: string): number {
  const children = tree.filter((n) => n.parentId === id)
  return children.length + children.reduce((n, child) => n + belowOf(tree, child.id), 0)
}
