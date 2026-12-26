/** A source's tools: one that is left out of the prompt says so, and not "Ask" as if the agent could use it (#1115). */
import { expect, it } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import en from '@nexgile/shared/i18n/locales/en.json'
import { getColumns, type ToolRow } from '../ToolsDataTable'

const words = en as Record<string, string>
const access = getColumns(((key: string) => words[key] ?? key) as never).find(column => 'accessorKey' in column && column.accessorKey === 'permission')!
const cell = (row: ToolRow) => renderToStaticMarkup((access.cell as (context: unknown) => ReactNode)({ row: { original: row } }) as never)

it('names a left-out tool Off, with the reason, whatever its rule is', () => {
  for (const permission of ['allowed', 'requires-permission'] as const) {
    const html = cell({ name: 'delete_tenant', description: '', permission, leftOut: true })
    expect(html).toContain('Off')
    expect(html).toContain('the agent is not offered this tool')
    expect(html).not.toContain('Ask')
  }
})
