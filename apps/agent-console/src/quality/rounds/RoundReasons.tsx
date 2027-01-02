/** Why marks of a round were low, the most first, and what somebody does with it: narrow the list below, go on in Studio, or take the file along. */
import { useEffect, useId } from 'react'
import { addressOf } from '../../api/client.ts'
import { makePath } from '../../case-tests/sets/address.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { FileMenu } from '../../ui/FileMenu.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { SeverityMark } from '../../ui/SeverityMark.tsx'
import { separatorFor } from '../../ui/spreadsheet.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { resultText } from '../results.ts'
import { CARD } from '../../ui/card.ts'
import { workInWords } from './which.ts'
import { improvePath, OTHERS, type RoundPage } from './words.ts'

interface RoundReasonsProps {
  area: AreaOfMe
  page: RoundPage
  /** Changes with each mark that comes. */
  moment: string
  zone: string | undefined
  /** The one that the list below is narrowed to. */
  asked: string | null
  pathOf(reason: string | null): string
}

export function RoundReasons({ area, page: { round, improve }, moment, zone, asked, pathOf }: RoundReasonsProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const id = useId()
  const params = { area: area.id, round: round.id }
  const known = useAnswer('quality_rounds.reasons', { params }, { every: 30_000, waits: round.judged === 0 })
  const { refresh } = known
  useEffect(() => {
    if (round.judged > 0) void refresh()
  }, [moment])
  if (round.judged === 0) return null
  const { data } = known
  const fileOf = (query: Record<string, string>): string => address.base + addressOf('quality_rounds.file', params, query)
  const packages = [...new Set(round.agents.map((one) => one.package))]
  return (
    <section aria-labelledby={id} data-round-reasons className={CARD}>
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('rounds.reasons')}
      </h2>
      <KnownPart known={known} isSecond>
        {data && (data.reasons.length === 0 && data.others === 0 ? (
          <p className="py-2 text-label text-secondary">{t('rounds.reasons.none')}</p>
        ) : (
          <Table label={t('rounds.reasons')} look="few" isInCard columns={[{ id: 'reason', name: t('rounds.reasons.reason') }, { id: 'runs', name: t('rounds.reasons.runs'), className: 'w-20' }, { id: 'lowest', name: t('rounds.reasons.lowest'), className: 'w-56' }]}>
            {data.reasons.map((one) => {
              const isShown = asked === one.id
              return (
                <Row key={one.id} data-reason={one.id}>
                  <RowName className={isShown ? 'bg-accent-tint' : ''}>
                    <Link to={pathOf(isShown ? null : one.id)} aria-current={isShown ? 'true' : undefined} className="font-medium underline underline-offset-2">
                      {one.text !== null ? <bdi>{visible(one.text)}</bdi> : one.means !== null ? visible(one.means) : `${visible(one.judge.title)}: ${resultText(texts, { result: one.lowest, least: one.least, most: one.most, problem: null })}`}
                    </Link>
                    <span className="block text-secondary">
                      {visible(one.judge.title)} {one.severity !== null && <SeverityMark severity={one.severity} />}
                    </span>
                  </RowName>
                  <Cell of="runs" className="tabular-nums"><strong className="font-semibold">{one.pieces.toLocaleString(language)}</strong></Cell>
                  <Cell of="lowest">
                    {one.runs.map((run, index) => (
                      <span key={run.run}>
                        {index > 0 && ', '}
                        <Link to={areaPath(area.id, 'runs', run.run)} className="underline underline-offset-2"><bdi>{visible(workInWords(texts, run, run.isAnswer, zone))}</bdi></Link>
                      </span>
                    ))}
                    <span className="block text-secondary">{resultText(texts, { result: one.lowest, least: one.least, most: one.most, problem: null })}</span>
                  </Cell>
                </Row>
              )
            })}
            {data.others > 0 && (
              <Row data-reason={OTHERS}>
                <RowName className={asked === OTHERS ? 'bg-accent-tint' : ''}>
                  <Link to={pathOf(asked === OTHERS ? null : OTHERS)} aria-current={asked === OTHERS ? 'true' : undefined} className="font-medium underline underline-offset-2">{t('rounds.reasons.others')}</Link>
                </RowName>
                <Cell of="runs" className="tabular-nums">{data.others.toLocaleString(language)}</Cell>
                <Cell of="lowest">{null}</Cell>
              </Row>
            )}
          </Table>
        ))}
        {data?.isCut && <p className="mt-2 text-label text-secondary">{t('rounds.reasons.cut')}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {round.low > 0 && maySee({ needs: 'case_sets.make' }, area.roles) && <LinkButton look="main" to={makePath(area.id, { round: { id: round.id, reason: asked } })}>{t('rounds.makeTests')}</LinkButton>}
          {round.low > 0 && improve.studio !== null && packages.map((name) => (
            <ButtonLink key={name} href={improvePath(improve.studio!, name)} target="_blank" rel="noreferrer">
              {t(packages.length === 1 ? 'rounds.improve' : 'rounds.improve.of', { package: visible(name) })}
            </ButtonLink>
          ))}
          <FileMenu label={t('rounds.file')} files={[{ href: fileOf({ language, separator: separatorFor(language) }), name: t('rounds.file.person') }, { href: fileOf({}), name: t('rounds.file.program') }]} />
        </div>
        {round.low > 0 && <p className="mt-2 text-label text-secondary">{t(improve.studio !== null ? 'rounds.improve.what' : `rounds.improve.whyNot.${improve.whyNot ?? 'none'}`)}</p>}
      </KnownPart>
    </section>
  )
}
