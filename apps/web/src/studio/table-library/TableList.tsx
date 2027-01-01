/** The tables of the library, one in each line (FLW-4): what they say and who answers for them, their version, and how many projects have them. */
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioDecisionTableInfo } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { useFirstNew } from '../first-new'
import { Badge, PHONE_BODY, PHONE_CELL, PHONE_HEAD, PHONE_NAME, PHONE_ROW, PHONE_TABLE, VersionWord } from '../skills/parts'
import { ownerWords } from './library-words'

/** Lines that are drawn at once. */
const LINES = 100
const HEAD = 'px-2 pb-2 text-start text-label-sm font-medium text-secondary'
const counted = (count: number) => ({ count, number: formatNumber(count) })

function Row({ of, isShown, href }: { of: StudioDecisionTableInfo; isShown: boolean; href: string }) {
  const { t } = useTranslation()
  const { id, name, title, version, waiting, newest, rows, projects, older } = of
  return (
    <tr role="row" className={`group relative border-t border-border ${PHONE_ROW} ${isShown ? 'bg-accent-tint' : 'hover:bg-sunken'} focus-within:bg-accent-tint`} data-library-entry={name} data-library-id={id}>
      <th role="rowheader" scope="row" className={`min-w-0 px-2 py-3 text-start align-top font-normal ${PHONE_NAME}`}>
        {/* The whole row is the link, and its name is the title alone */}
        <ShellLink href={href} dir="auto" aria-current={isShown ? 'true' : undefined} className="text-label font-semibold outline-none wrap-anywhere after:absolute after:inset-0 group-hover:text-accent focus-visible:after:ring-2 focus-visible:after:ring-accent focus-visible:after:ring-inset">{written(title)}</ShellLink>
        <span className="mt-0.5 block text-label-sm text-secondary wrap-anywhere">{t('studio.tableLibrary.list.row', { ...counted(rows), owner: ownerWords(t, of) })}</span>
        {waiting !== null && <span className="block text-label-sm text-secondary" data-library-waits={waiting}>{version === null ? t('studio.skills.waits') : t('studio.skills.waitsNewer', { version: formatNumber(waiting) })}</span>}
      </th>
      <td role="cell" className={`px-2 py-3 align-top text-label tabular-nums ${PHONE_CELL}`}><VersionWord />{formatNumber(version ?? waiting ?? newest)}</td>
      <td role="cell" className={`px-2 py-3 align-top text-label ${PHONE_CELL}`}>
        {projects === 0 ? <span className="text-secondary"><span aria-hidden="true">—</span><span className="sr-only">{t('studio.tableLibrary.uses.nobody')}</span></span> : (
          <span className="flex min-w-0 flex-col items-start gap-1">
            <span data-library-projects={projects}>{t('studio.tableLibrary.uses.projects', counted(projects))}</span>
            {older > 0 && <Badge look="old" data-library-older={older}>{t('studio.tableLibrary.uses.olderCount', counted(older))}</Badge>}
          </span>
        )}
      </td>
    </tr>
  )
}

export function TableList({ tables, shown, pathOf }: { tables: readonly StudioDecisionTableInfo[]; /** The one that stands beside the list. */ shown: string | null; pathOf(id: string): string }) {
  const { t } = useTranslation()
  const [most, setMost] = useMoreLines(LINES)
  const [body, goOn] = useFirstNew<HTMLTableSectionElement>()
  const hidden = tables.length - most
  return (
    <div className="min-w-0">
      <table role="table" className={`w-full table-fixed border-collapse ${PHONE_TABLE}`} data-library-tables={tables.length}>
        <caption className="sr-only">{t('studio.tableLibrary.title')}</caption>
        <colgroup><col /><col className="w-20 lg:max-xl:w-16" /><col className="w-36 lg:max-xl:w-24" /></colgroup>
        <thead role="rowgroup" className={PHONE_HEAD}><tr role="row"><th role="columnheader" scope="col" className={HEAD}>{t('studio.tableLibrary.list.table')}</th><th role="columnheader" scope="col" className={HEAD}>{t('studio.skills.column.version')}</th><th role="columnheader" scope="col" className={HEAD}>{t('studio.skills.column.usedBy')}</th></tr></thead>
        <tbody role="rowgroup" ref={body} className={PHONE_BODY}>{tables.slice(0, most).map((table) => <Row key={table.id} of={table} isShown={table.id === shown} href={pathOf(table.id)} />)}</tbody>
      </table>
      {hidden > 0 && <button type="button" onClick={goOn(() => setMost(most + LINES))} className={`${LINK} mt-2 min-h-8 px-2`} data-library-more="">{t('studio.tableLibrary.list.more', counted(Math.min(hidden, LINES)))}</button>}
    </div>
  )
}
