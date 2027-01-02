/**
 * Which runs have read a document, by what stood in it then (docs/agents/knowledge-bases.md, "Something in a document was wrong"). Whoever changes documents sees how many, and the way to
 * these runs is there for whoever may find runs by everything.
 */
import { useState } from 'react'
import { type AreaOfMe, isHere, seesAllRuns } from '../../pages/index.ts'
import { addressOf } from '../../runs/filter.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { visible } from '../../ui/outside.ts'
import { momentIn } from '../../ui/time.ts'
import { documentPath } from '../address.ts'

interface OfReads {
  area: AreaOfMe
  base: string
  name: string
  /** Since which version its text is as this page shows it. Null: the document is not here any more, or stands in an index of the company, which has no versions. */
  version: number | null
  hasVersions: boolean
  timeZone: string | undefined
}

/** Closed at first, because most people come to read the document. */
export function WhoHasRead(of: OfReads) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(false)
  return (
    <details className="mb-6 max-w-3xl" data-reads onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex min-h-9 items-center gap-1 text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11">{t('bases.document.reads')}</summary>
      {isOpen && <Reads {...of} />}
    </details>
  )
}

function Reads({ area, base, name, version, hasVersions, timeZone }: OfReads) {
  const { t, language } = useTexts()
  const known = useAnswer('knowledge_bases.document_reads', { params: { area: area.id, base }, query: { name } })
  const [chosen, setChosen] = useState<readonly string[] | null>(null)
  const { document = '', versions = [] } = known.data ?? {}
  // the one that somebody looks at, or the only one
  const first = versions.length === 1 ? versions : versions.filter((one) => one.version === String(version))
  const picked = (chosen ?? first.map((one) => one.version)).filter((one) => versions.some((other) => other.version === one))
  const mayFind = seesAllRuns(area.roles) && isHere({ feature: 'runs' }, area)
  const canChoose = mayFind && hasVersions && versions.length > 1
  const nameOf = (one: string): string => (hasVersions ? t('bases.document.reads.version', { version: one }) : t('bases.document.reads.outside'))
  return (
    <KnownPart known={known} isSecond>
      <div className="mt-2 space-y-3 text-label">
        {versions.length === 0 ? (
          <p>{t('bases.document.reads.none')}</p>
        ) : (
          <>
            {mayFind && <p>{t('bases.document.reads.about')}</p>}
            <Table
              label={t('bases.document.reads')}
              columns={[
                { id: 'version', name: t('bases.document.reads.column.version') }, { id: 'runs', name: t('bases.document.reads.column.runs') },
                { id: 'first', name: t('bases.document.reads.column.first') }, { id: 'last', name: t('bases.document.reads.column.last') },
              ]}
            >
              {versions.map((one) => (
                <Row key={one.version} data-read={one.version}>
                  <RowName>
                    <span className="flex items-start gap-2">
                      {canChoose && (
                        <input
                          type="checkbox" className="mt-0.5 size-4 shrink-0 pointer-coarse:size-6" aria-label={t('bases.document.reads.choose', { version: visible(nameOf(one.version)) })} checked={picked.includes(one.version)}
                          onChange={(event) => setChosen([...picked.filter((other) => other !== one.version), ...(event.target.checked ? [one.version] : [])])}
                        />
                      )}
                      {hasVersions && one.version !== String(version) ? (
                        <Link to={documentPath(area.id, base, { name, version: Number(one.version) })} className="underline underline-offset-2">
                          {nameOf(one.version)}
                        </Link>
                      ) : (
                        nameOf(one.version)
                      )}
                    </span>
                  </RowName>
                  <Cell of="runs">
                    {new Intl.NumberFormat(language).format(one.runs)}
                    {one.open > 0 && <span className="block text-secondary">{t('bases.document.reads.open', { count: one.open })}</span>}
                  </Cell>
                  <Cell of="first">{momentIn(language, Date.parse(one.first), timeZone)}</Cell>
                  <Cell of="last">{momentIn(language, Date.parse(one.last), timeZone)}</Cell>
                </Row>
              ))}
            </Table>
            {mayFind && (picked.length === 0 && hasVersions ? <p className="text-secondary">{t('bases.document.reads.noneChosen')}</p> : (
              <LinkButton to={areaPath(area.id, 'runs') + addressOf({ document, documentBy: 'touched', ...(hasVersions && { documentVersion: picked.join() }) }, { isList: true })}>{t('bases.document.reads.go')}</LinkButton>
            ))}
          </>
        )}
      </div>
    </KnownPart>
  )
}
