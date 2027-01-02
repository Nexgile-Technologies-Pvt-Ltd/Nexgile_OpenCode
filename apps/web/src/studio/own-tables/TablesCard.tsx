/** The tables of a project that came as files (DAT-6), beside a conversation: which file, how much is in it, and the way to add one. */
import { Suspense, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileSpreadsheet, FileUp } from 'lucide-react'
import type { ReadResult } from '@nexgile/agent-spec/files'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { ASIDE_CARD } from '../try/chat/ExamplesCard'
import { filesOfTables } from './take-in'
import { rowsWords } from './words'

/** Read when somebody opens it: it brings the program that reads a file. */
const AddTables = lazyPart(() => import('./AddTables').then((module) => ({ default: module.AddTables })))

export interface AddTablesButtonProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  read: ReadResult
  version: number
  /** Who is chosen at first. */
  agent: string | null
  role: string | null
  onReload(): Promise<void>
  className?: string
}
/** The way to add a file, and what became of it. */
export function AddTablesButton({ onReload, className = '', ...props }: AddTablesButtonProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const [added, setAdded] = useState<number | null>(null)
  return (
    <>
      <SaidHere isResult>{added !== null && <p className="text-label-sm font-medium" data-tables-added={added}>{t('studio.ownTables.card.added', { count: added, number: formatNumber(added) })}</p>}</SaidHere>
      <SecondaryButton onClick={() => { setAdded(null); setOpen(true) }} className={`gap-1.5 ${className}`} data-open-add-tables=""><FileUp aria-hidden="true" className="size-4 shrink-0" />{t('studio.ownTables.card.add')}</SecondaryButton>
      {isOpen && (
        <Suspense fallback={null}>
          <AddTables
            {...props} onReload={onReload} onClose={() => setOpen(false)}
            onAdded={async (tables) => {
              // whoever reads that a table is there asks about it at once, and the page sends the version that it has read
              await onReload().catch(() => undefined)
              setOpen(false)
              setAdded(tables)
            }}
          />
        </Suspense>
      )}
    </>
  )
}

/** So many files show beside a conversation. All of them stand on the business map. */
const SHOWN = 5

export interface TablesCardProps extends Omit<AddTablesButtonProps, 'className'> {
  /** Whoever may change the project adds a file. */
  mayAdd: boolean
  hrefOf(entry: { kind: string; id: string }): string
  allHref: string
}

export function TablesCard({ mayAdd, hrefOf, allHref, ...adding }: TablesCardProps) {
  const { t } = useTranslation()
  const { read } = adding
  const files = useMemo(() => filesOfTables(read.package.model), [read])
  return (
    <section aria-labelledby="chat-tables" className={ASIDE_CARD} data-chat-part="tables">
      <h2 id="chat-tables" className="text-label font-semibold">{t('studio.ownTables.card.title')}</h2>
      {files.length === 0 && <p className="text-label-sm text-secondary" data-no-tables="">{t('studio.ownTables.card.none')}</p>}
      {files.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-2">
          {files.slice(0, SHOWN).map(({ name, sheets, lists, rows, objects }) => (
            <li key={name} className="flex min-w-0 items-start gap-2" data-file-of-tables={name}>
              <FileSpreadsheet aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
              <span className="flex min-w-0 flex-col">
                <ShellLink href={hrefOf({ kind: 'object', id: objects[0]! })} dir="auto" className="line-clamp-2 w-fit max-w-full rounded-sm font-semibold outline-none wrap-anywhere hover:underline focus-visible:ring-2 focus-visible:ring-accent"><bdi>{name}</bdi></ShellLink>
                <span className="text-label-sm text-secondary" data-file-size="">
                  {sheets === 0 && lists < 2 ? t('studio.ownTables.card.size', { rows: rowsWords(t, rows) }) : t('studio.ownTables.card.sizeOf', { rows: rowsWords(t, rows), sheets: t(sheets > 0 ? 'studio.ownTables.card.sheets' : 'studio.ownTables.card.lists', { count: sheets || lists, number: formatNumber(sheets || lists) }) })}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {files.length > SHOWN && <ShellLink href={allHref} className={`${LINK} w-fit`} data-all-tables="">{t('studio.ownTables.card.all', { count: files.length, number: formatNumber(files.length) })}</ShellLink>}
      {mayAdd && <AddTablesButton {...adding} className="w-full" />}
    </section>
  )
}
