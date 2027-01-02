/** A file that a program of an agent has made (SBX-3), as somebody sees it without saving it: a chart as a picture, and the first rows of a table. */
import { wordOfType } from '@nexgile/agent-spec/file-kinds'
import { useId, useState } from 'react'
import { addressOf } from '../api/client.ts'
import { FileLink } from '../inbox/pages/GivenFiles.tsx'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { Button } from '../ui/Button.tsx'
import { FIELD } from '../ui/field.ts'
import { sizeOf } from '../ui/size.ts'
import { visible } from '../ui/outside.ts'
import { Waiting } from '../ui/Page.tsx'
import { kindName } from './words.ts'

export interface MadeFileProps {
  area: string
  file: { id: string; name: string; type: string; size: number; /** A model has drawn it. */ isDrawn?: boolean }
}

/** What a file is does not change. */
const EVERY_MS = 600_000

/** Whoever wants to read one opens it: an answer stays short. */
const WITH_PAGES: readonly string[] = ['word', 'powerpoint', 'pdf', 'text', 'web', 'json', 'xml']
const WRITTEN = { path: 'files/written', load: async () => (await withLateTexts(import('./WrittenLook.tsx'), 'files', 'inbox.files', 'made', 'paper', 'written')).WrittenLook }

/** With its name below it, as it stands under an answer. */
export function MadeFile({ area, file }: MadeFileProps) {
  const { t, language } = useTexts()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  return (
    <figure className="min-w-0 rounded-lg border bg-paper p-3">
      <MadeLook area={area} file={file} />
      <figcaption className="text-label not-first:mt-2">
        <FileLink area={area} file={file} /> <span className="text-secondary">{t('made.picture.size', { kind: kindName(t, file.type), size: sizeOf(language, file.size) })}</span>
        {file.isDrawn && <p>{t('made.picture.byModel')}</p>}
      </figcaption>
      {WITH_PAGES.includes(wordOfType(file.type)) && (
        <div className="mt-2">
          <Button aria-expanded={isOpen} aria-controls={id} aria-label={t(isOpen ? 'files.pages.hide.of' : 'files.pages.show.of', { name: visible(file.name) })} onClick={() => setOpen(!isOpen)}>
            {t(isOpen ? 'files.pages.hide' : 'files.pages.show')}
          </Button>
          <div id={id} className="mt-3 empty:hidden">
            {isOpen && <OpenPage page={WRITTEN} area={area} file={file} />}
          </div>
        </div>
      )}
    </figure>
  )
}

/** What of it can be seen. Of a text or a program: nothing. */
export function MadeLook({ area, file }: MadeFileProps) {
  const word = wordOfType(file.type)
  return word === 'picture' ? <Picture area={area} file={file} isOfModel={file.isDrawn === true} /> : word === 'csv' || word === 'excel' ? <TableLook area={area} file={file} /> : null
}

/** The Runtime draws it once more, so nothing that hides in the file comes to the browser. */
export function Picture({ area, file: { id, name }, isOfModel }: { area: string; file: Pick<MadeFileProps['file'], 'id' | 'name'>; isOfModel: boolean }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const [isLost, setLost] = useState(false)
  if (isLost) return <p className="text-label text-secondary">{t('made.picture.lost')}</p>
  // the paper of a chart is white, also where the page is dark
  return <img src={address.base + addressOf('files.page_picture', { area, file: id, page: 1 })} alt={t(isOfModel ? 'made.picture.byModel.alt' : 'made.picture.alt', { name: visible(name) })} loading="lazy" onError={() => setLost(true)} className="max-h-96 min-h-24 max-w-full rounded-md bg-white object-contain" />
}

export function TableLook({ area, file: { id, name } }: { area: string; file: Pick<MadeFileProps['file'], 'id' | 'name'> }) {
  const { t, language } = useTexts()
  const choice = useId()
  const [sheet, setSheet] = useState(1)
  const { data, error } = useAnswer('files.table', { params: { area, file: id }, query: { sheet } }, { every: EVERY_MS })
  if (error && !data) return <p className="text-label text-secondary">{t('made.table.lost')}</p>
  if (!data) return <Waiting />
  const { sheets, rows, count, columns, isWhole } = data
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  const shown = rows[0]?.cells.length ?? 0
  const said = [
    !isWhole ? t('made.table.begin', { shown: number(rows.length) }) : count > rows.length ? t('made.table.rowsShown', { shown: number(rows.length), all: number(count) }) : t('made.table.rows', { count }),
    columns > shown && t('made.table.columnsShown', { shown: number(shown), all: number(columns) }),
  ].filter(Boolean).join(', ')
  return (
    <div className="min-w-0 space-y-2 text-label">
      {sheets.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={choice} className="text-secondary">
            {t('made.table.sheet')}
          </label>
          <select id={choice} value={sheet} onChange={(event) => setSheet(Number(event.target.value))} className={`${FIELD} w-auto max-w-full`}>
            {sheets.map((one, index) => (
              <option key={index} value={index + 1}>
                {visible(one)}
              </option>
            ))}
          </select>
        </div>
      )}
      {rows.length === 0 ? (
        <p className="text-secondary">{t('made.table.empty')}</p>
      ) : (
        <>
          <div role="region" tabIndex={0} aria-label={t('made.table.of', { name: visible(name) })} className="max-h-80 overflow-auto rounded-md border border-subtle">
            <table className="border-collapse text-label tabular-nums">
              <thead className="sr-only">
                <tr>
                  <th scope="col">{t('made.table.row')}</th>
                  {rows[0]!.cells.map((_, column) => (
                    <th key={column} scope="col">
                      {letterOf(column)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {rows.map((row) => (
                  <tr key={row.number}>
                    <th scope="row" className="bg-sunken px-2 py-1 text-end font-normal text-secondary">
                      {row.number}
                    </th>
                    {row.cells.map((cell, column) => (
                      <td key={column} className="max-w-80 border-s border-subtle px-2 py-1 align-top break-words">
                        {cell === null ? <abbr title={t('made.table.notCalculated')}>=</abbr> : <bdi>{visible(cell)}</bdi>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.some(({ cells }) => cells.includes(null)) && <p className="text-secondary">= {t('made.table.notCalculated')}</p>}
          <p className="text-secondary">{said}</p>
        </>
      )}
    </div>
  )
}

/** `A`, `Z`, `AA`: as a program for tables names its columns. */
export const letterOf = (column: number): string => (column < 26 ? '' : letterOf(Math.floor(column / 26) - 1)) + String.fromCharCode(65 + (column % 26))
