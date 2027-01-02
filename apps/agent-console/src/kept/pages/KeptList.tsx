/** What the workflows of the area keep between their runs, the value that changed last first. The address has the search in it. */
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { inOneLine, keptName, workflowName } from '../words.ts'
import { MemoryTabs } from './MemoryTabs.tsx'

const COLUMNS = { workflow: '@xl:w-3/12', name: '@xl:w-4/12', value: '@xl:w-3/12', changed: '@xl:w-2/12' } as const
const CELL = 'px-3 py-2.5 align-top wrap-anywhere @max-xl:block @max-xl:border-0 @max-xl:p-0'

export function KeptList({ area }: { area: AreaOfMe }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [search, workflow, after] = [asked.get('search')?.trim() ?? '', asked.get('workflow') ?? '', asked.get('after') ?? '']
  const [name, id] = workflow.split('/')
  const known = useAnswer('kept.list', { params: { area: area.id }, query: { ...(search && { search }), ...(name && id && { package: name, workflow: id }), ...(after && { after }) } })
  const { data } = known
  const go = (query: Record<string, string>): void => {
    const text = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '')).toString()
    address.go(areaPath(area.id, 'memory', 'values') + (text && `?${text}`))
  }
  const nothing = nothingOn(t, after, t(search || workflow ? 'keeps.nothing' : 'keeps.empty'))
  const workflows = new Map(data?.workflows.map((one) => [`${one.package}/${one.workflow}`, one]))
  /** Two packages can have a workflow of the same name. */
  const names = [...workflows.values()].map(workflowName)
  const options = [...workflows].map(([value, one]) => ({ value, words: names.filter((other) => other === workflowName(one)).length > 1 ? `${workflowName(one)} (${one.package})` : workflowName(one) }))
  // one that keeps nothing any more is still what the address asks for
  if (workflow && !workflows.has(workflow)) options.push({ value: workflow, words: visible(workflow) })
  options.sort((a, b) => a.words.localeCompare(b.words, language))
  return (
    <Page title={t('memory.title')} open={t('keeps.title')}>
      <MemoryTabs area={area} shown="values" />
      <p className="mb-4 max-w-prose text-secondary">{t('keeps.explained')}</p>
      <ListForm values={{ search, workflow }} from={after} found={data ? { count: data.values.length, hasMore: data.next !== null, nothing } : null} send={t('runs.list.find')} onSend={go} className="max-w-4xl">
        <ListField label={t('keeps.search')} className="min-w-0 flex-1 basis-64">
          <input name="search" type="search" maxLength={500} className={FIELD} />
        </ListField>
        <ListField label={t('keeps.column.workflow')} className="basis-56">
          <select name="workflow" className={FIELD}>
            <option value="">{t('keeps.workflow.all')}</option>
            {options.map(({ value, words }) => (
              <option key={value} value={value}>
                {words}
              </option>
            ))}
          </select>
        </ListField>
      </ListForm>
      <KnownPart known={known}>
        {data?.values.length === 0 && <Notice>{nothing}</Notice>}
        {data && data.values.length > 0 && (
          // where there is no room for four columns, such as on a phone, they stand below each other, and the roles say that it is a table all the same
          <div className="@container max-w-4xl overflow-hidden rounded-lg border bg-paper">
            <table role="table" aria-label={t('keeps.title')} className="w-full table-fixed border-collapse text-start text-label @max-xl:block">
              <thead role="rowgroup" className="@max-xl:sr-only">
                <tr role="row" className="text-secondary">
                  {(Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).map((column) => (
                    <th key={column} role="columnheader" scope="col" className={`px-3 py-2 text-start font-normal ${COLUMNS[column]}`}>
                      {t(`keeps.column.${column}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup" className="@max-xl:block">
                {data.values.map((one) => (
                  <tr key={one.id} role="row" className="border-t border-subtle @max-xl:block @max-xl:space-y-1 @max-xl:px-3 @max-xl:py-3 @max-xl:first:border-t-0">
                    <td role="cell" className={CELL}>
                      {workflowName(one)}
                    </td>
                    <th role="rowheader" scope="row" className={`text-start font-medium ${CELL}`}>
                      <Link to={areaPath(area.id, 'memory', 'values', one.id)} className="underline-offset-2 hover:underline">
                        <bdi>{keptName(texts, one)}</bdi>
                      </Link>
                    </th>
                    <td role="cell" className={CELL}>
                      <bdi>{inOneLine(texts, one)}</bdi>
                    </td>
                    <td role="cell" className={`text-secondary ${CELL}`}>
                      <span className="@xl:hidden">{t('keeps.column.changed')}: </span>
                      {momentIn(language, Date.parse(one.changedAt))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && (
          <ListPages
            label={t('keeps.pages')}
            back={after ? { text: t('memory.newest'), go: () => go({ search, workflow }) } : null}
            on={data.next === null ? null : { text: t('agents.list.more'), go: () => go({ search, workflow, after: data.next! }) }}
          />
        )}
      </KnownPart>
    </Page>
  )
}
