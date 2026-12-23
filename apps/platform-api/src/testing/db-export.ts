/** Writes the text that a script of `scripts/db-export` would write for the given objects (DBR-1). Tests only. */
export interface ExportedObject {
  kind: string
  schema: string | null
  name: string
  text: string
  on?: string
  arguments?: string
  unreadable?: string
}

export function exportText(database: 'oracle' | 'sqlserver' | 'postgresql' | 'db2' | 'mysql', objects: ExportedObject[], more: { name?: string; server?: string; time?: string } = {}): string {
  const counts: Record<string, number> = {}
  const lines = [`@@ ${JSON.stringify({ format: 'nexgile-db-export', version: 1, database, server: more.server ?? '1.0', name: more.name ?? 'shop', time: more.time ?? '2026-12-22T09:00:00Z' })}`]
  for (const { text, ...head } of objects) {
    counts[head.kind] = (counts[head.kind] ?? 0) + 1
    lines.push(`@@ ${JSON.stringify(head)}`, ...text.split('\n').map((line) => `|${line}`))
  }
  return [...lines, `@@ ${JSON.stringify({ end: true, counts })}`, ''].join('\n')
}
