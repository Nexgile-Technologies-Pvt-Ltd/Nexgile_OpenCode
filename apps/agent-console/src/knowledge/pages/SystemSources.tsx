/** The places in document systems that a knowledge base reads, below its websites: what each one is, who may see its documents, how often it is read and how it stands (KBS-8). */
import { useNow, useTexts } from '../../state/console.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { sourcePath } from '../address.ts'
import { nameOfPlace, standsText, whatText, whoText } from '../document-systems.ts'
import { repeatText, type SystemSource } from '../sources.ts'
import { systemCalled } from '../systems.ts'
import type { OfBase } from './BasePage.tsx'
import { DOTS } from './SourceCard.tsx'
import { SystemMark } from './SystemMark.tsx'

export function SystemSources({ area, base, sources }: Pick<OfBase, 'area' | 'base'> & { sources: readonly SystemSource[] }) {
  const texts = useTexts()
  const { t } = texts
  const now = useNow()
  return (
    <Table
      label={t('bases.sources.systems')}
      look="many"
      columns={[
        { id: 'source', name: t('bases.sources.column.source'), className: '@4xl:w-[19%]' },
        { id: 'what', name: t('bases.sources.column.place'), className: '@4xl:w-[24%]' },
        { id: 'who', name: t('bases.sources.column.who'), className: '@4xl:w-[14%]' },
        { id: 'repeats', name: t('bases.sources.repeats') },
        { id: 'state', name: t('bases.sources.column.state'), className: '@4xl:w-[15%]' },
        { id: 'go', name: t('bases.sources.settings'), isUnseen: true, className: '@4xl:w-40' },
      ]}
    >
      {sources.map((source) => {
        const { tone, text, isWrong } = standsText(texts, source, now, base.timeZone)
        const [name, title] = [systemCalled(source.kind).title, visible(source.title)]
        const isNamed = source.title !== nameOfPlace(source.system.names)
        const to = sourcePath(area.id, base.id, source.id, isWrong && source.last?.state !== 'failed' && source.last?.pages && (source.last.pages.broken ?? 0) + (source.last.pages.unreadable ?? 0) > 0 ? { show: 'broken,unreadable' } : {})
        return (
          <Row key={source.id} data-source={source.id}>
            <RowName className="leading-6">
              <span className="flex items-start gap-2.5">
                <SystemMark system={source.kind} />
                <span className="min-w-0 pt-1">
                  <Link to={sourcePath(area.id, base.id, source.id)} className="font-semibold underline-offset-2 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                    {name}
                    <span className="sr-only">: {title}</span>
                  </Link>
                  {isNamed && (
                    <span className="block text-secondary">
                      <bdi>{title}</bdi>
                    </span>
                  )}
                </span>
              </span>
            </RowName>
            <Cell className="leading-6 @4xl:pt-4 @max-4xl:pt-1.5">
              <bdi>{whatText(texts, source)}</bdi>
            </Cell>
            <Cell of="who" className="leading-6 @4xl:pt-4">
              {whoText(texts, source)}
            </Cell>
            <Cell of="repeats" className="leading-6 @4xl:pt-4">
              {repeatText(texts, source.repeats)}
            </Cell>
            <Cell of="state" className="leading-6 @4xl:pt-4">
              <span id={`source-${source.id}-state`} data-state={tone} className="inline-flex items-start gap-2">
                <span aria-hidden className={`mt-2 size-2 shrink-0 rounded-full ${DOTS[tone]}`} />
                {text}
              </span>
            </Cell>
            <Cell className="@max-4xl:pt-2">
              <LinkButton to={to} aria-label={t(isWrong ? 'bases.sources.seeWhy.of' : source.may.set ? 'bases.sources.settings.of' : 'bases.sources.open.of', { source: title })}>
                {t(isWrong ? 'bases.sources.seeWhy' : source.may.set ? 'bases.sources.settings' : 'bases.sources.open')}
              </LinkButton>
            </Cell>
          </Row>
        )
      })}
    </Table>
  )
}

/** That nobody finds here what they may not open there. */
export function RightsCome({ systems }: { systems: string }) {
  const { t } = useTexts()
  return (
    <div className="max-w-3xl rounded-lg border bg-fill-hover px-4 py-4">
      <h3 className="mb-1 text-label-lg font-semibold">{t('bases.sources.rightsCome')}</h3>
      <p className="max-w-prose text-label text-secondary">{t('bases.sources.rightsCome.more', { systems })}</p>
      <p className="mt-2 max-w-prose text-label text-secondary">{t('bases.sources.rightsCome.agents')}</p>
    </div>
  )
}
