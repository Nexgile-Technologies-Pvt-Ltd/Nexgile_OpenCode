/** The examples of the package format (packages/agent-spec/fixtures/v1). */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { PackageFiles } from '@nexgile/agent-spec/files'

export function example(name: 'refund' | 'everything' | 'credit' | 'complaints' | 'deliveries' | 'notes' | 'offer' | 'price-check' | 'orders' | 'bulk-order' | 'supplier-claims' | 'signed-contract' | 'lamp-help' | 'contract-changes' | 'tasks' | 'targets' | 'opening-hours' | 'customs-news' | 'lending' | 'small-repair'): PackageFiles {
  const root = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1', name)
  return new Map(readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
    const path = join(entry.parentPath, entry.name)
    return [relative(root, path).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))]
  }))
}
