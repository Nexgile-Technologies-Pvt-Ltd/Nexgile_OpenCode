/** Browser fixture of ../print-rows.browser.test.ts: a table of 150 work items and a matrix of 40 features in 12 places. */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { WorkItemListItem } from '@nexgile/platform-client'
import { Matrix } from '../../places/Matrix'
import { groupsOf, matrixOf } from '../../places/model'
import { places } from '../../places/__tests__/fixtures'
import { NO_LOOKUPS } from '../../views/cells'
import { columnsOfLayout } from '../../views/model/columns'
import { TableView } from '../../views/TableView'
import { emptySection, rowsOf } from '../../views/model/sections'
import { uid } from '../../parity/__tests__/fixtures'

setupI18n([initReactI18next])

const nothing = () => {}
const items = Array.from({ length: 150 }, (_, n): WorkItemListItem => ({
  id: uid(n + 1), key: `NEX-${n + 1}`, number: n + 1, projectId: uid(1000), version: 1, updatedAt: '2026-12-01T10:00:00.000Z', title: `Item number ${n + 1} here`,
  status: 'ready', priority: 'medium', assigneeId: null, assigneeName: null, assigneeFormer: false, phaseId: null, dueDate: null,
}))
const rows = rowsOf([{ ...emptySection('all', null, null, 150), items, complete: true }], false)
const matrix = matrixOf(places({
  places: Array.from({ length: 12 }, (_, n) => ({ id: uid(200 + n), name: `Shop number ${n + 1} there`, group: null })),
  features: Array.from({ length: 40 }, (_, n) => ({ id: uid(300 + n), name: `feature-${n + 1}`, title: `Feature number ${n + 1} here`, level: 1, states: [] })),
}))

const page = location.hash === '#places'
  ? <Matrix matrix={matrix} groups={groupsOf(matrix.columns)} totals={{ features: 40, places: 12 }} mayEdit={false} at={{ row: 0, column: 0 }} block={null} nameOf={(c) => c.place.name ?? ''} hrefOf={(n) => `/f/${n}`} day={(d) => d} onMove={nothing} onChoose={nothing} onOpen={nothing} />
  : <TableView label="Work items" columns={columnsOfLayout({})} rows={rows} sort={[]} groupBy={null} selection={null} order={[]} headerCheck="unchecked" actions={{ orgSlug: 'acme-dev', lookups: NO_LOOKUPS, editable: new Set(), saving: new Set(), onEdit: nothing, onBlock: nothing }} onSort={nothing} onResize={nothing} onToggleGroup={nothing} onLoadMore={nothing} onSelect={nothing} onSelectAll={nothing} />

createRoot(document.getElementById('root')!).render(<main id="main">{page}</main>)
