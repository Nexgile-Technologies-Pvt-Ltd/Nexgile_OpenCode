/** What it takes to read a large file, by its kind: for whoever decides how large files can be here (docs/agents/files.md#what-it-takes-to-read-one). */
import { useId } from 'react'
import { inWords } from '../../i18n/in-words.ts'
import type { TextKey } from '../../i18n/index.ts'
import { type Shown, useTexts } from '../../state/console.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Cell, type Column, Row, RowName, Table } from '../../ui/Table.tsx'
import type { Space } from '../look.ts'

const MB = 1024 * 1024
const KIND: Readonly<Record<Space['reading'][number]['kind'], TextKey>> = {
  pdf: 'areaFiles.kinds.pdf', scan: 'areaFiles.kinds.scan', word: 'areaFiles.kinds.word', excel: 'areaFiles.kinds.excel', csv: 'areaFiles.kinds.csv', powerpoint: 'areaFiles.kinds.powerpoint', zip: 'areaFiles.kinds.zip',
  email: 'areaFiles.kinds.email',
}

export function KindsAndSizes({ known }: { known: Shown<Space> }) {
  const { t } = useTexts()
  const id = useId()
  const columns: Column[] = [{ id: 'kind', name: t('areaFiles.kinds.kind') }, { id: 'most', name: t('areaFiles.kinds.most') }, { id: 'memory', name: t('areaFiles.kinds.memory') }]
  const mb = (bytes: number): string => t('areaFiles.sizes.mb', { size: Math.round(bytes / MB) })
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-paper pt-4 pb-2">
      <h2 id={id} className="mb-1 px-4 text-label-lg font-semibold">
        {t('areaFiles.kinds.title')}
      </h2>
      <KnownPart known={known} isSecond>
        {known.data && (
          <>
            <p className="mb-2 px-4 text-label text-secondary">{t('areaFiles.kinds.about')}</p>
            <Table label={t('areaFiles.kinds.title')} columns={columns} look="tiny" isInCard>
              {known.data.reading.map(({ kind, memory, pages, inside }) => (
                <Row key={kind}>
                  <RowName className="font-medium whitespace-nowrap">{inWords(t, KIND, kind)}</RowName>
                  <Cell of="most">
                    {[mb(known.data!.sizes.file), pages !== null && t('areaFiles.kinds.pages', { count: pages }), inside !== null && t('areaFiles.kinds.inside', { size: Math.round(inside / 1024 / MB) })].filter(Boolean).join(', ')}
                  </Cell>
                  <Cell of="memory" className="whitespace-nowrap">{t('areaFiles.kinds.under', { size: mb(memory) })}</Cell>
                </Row>
              ))}
            </Table>
          </>
        )}
      </KnownPart>
    </section>
  )
}
