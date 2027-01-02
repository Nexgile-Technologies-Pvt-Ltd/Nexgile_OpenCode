/** Letters that may say that somebody was hurt, or can be: the oldest one that waits in front. The address says which ones. */
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { GuideLink } from '../../ui/GuideLink.tsx'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dayIn, momentIn } from '../../ui/time.ts'
import { type Asked, askedOf, type DangerState, pathToDanger, pathToDangers, personIn, type Report, saysIn, STATES } from '../danger.ts'
import { LeftOut } from './LeftOut.tsx'
import { whyUnread } from './Sentences.tsx'

export function DangerList({ area }: { area: AreaOfMe }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = askedOf(address.query())
  const { state, after } = asked
  const known = useAnswer('danger_reports.list', { params: { area: area.id }, query: { state, ...(after && { after }) } })
  const { data } = known
  const go = (to: Partial<Asked>): void => address.go(pathToDangers(area.id, { ...asked, after: '', ...to }))
  const number = (of: number): string => new Intl.NumberFormat(language).format(of)
  return (
    <Page title={t('danger.title')}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('danger.explained')} <GuideLink guide="danger-in-a-letter">{t('danger.guide')}</GuideLink></p>
      <div className="mb-4">
        <Segments<DangerState>
          label={t('danger.which')} field="state" chosen={state} onChoose={(to) => go({ state: to })}
          options={STATES.map((id) => ({ id, name: id === 'open' && data ? t('danger.which.open.count', { number: number(data.open) }) : t(`danger.which.${id}`) }))}
        />
      </div>
      <KnownPart known={known}>
        {data?.reports.length === 0 && <Notice>{nothingOn(t, after, t(`danger.empty.${state}`))}</Notice>}
        {data && data.reports.length > 0 && (
          <div className="max-w-5xl">
            <Table
              label={t('danger.title')} look="few"
              columns={[{ id: 'letter', name: t('danger.column.letter'), className: 'w-[55%]' }, { id: 'came', name: t('danger.came') }, { id: 'who', name: t(`danger.column.${state}`) }]}
            >
              {data.reports.map((one) => <Line key={one.id} area={area.id} report={one} />)}
            </Table>
          </div>
        )}
        {data && (
          <ListPages
            label={t('danger.pages')}
            back={after ? { text: t('danger.toBegin'), go: () => go({}) } : null}
            on={data.next === null ? null : { text: t('agents.list.more'), go: () => go({ after: data.next! }) }}
          />
        )}
        {data && <LeftOut area={area} notRead={data.notRead} packages={data.packages} known={known} />}
      </KnownPart>
    </Page>
  )
}

function Line({ area, report }: { area: string; report: Report }) {
  const { t, language } = useTexts()
  const { id, says, sentences, name, contact, came, run, state, decidedBy, decidedAt } = report
  const who = name ?? contact
  return (
    <Row data-danger={id}>
      <RowName>
        <Link to={pathToDanger(area, id)} className="font-medium underline-offset-2 hover:underline">{saysIn(t, says)}</Link>
        {sentences === null ? <span className="block text-secondary">{whyUnread(t, report)}</span> : <bdi className="block break-words">{t('runs.quoted', { text: visible(sentences[0]!) })}</bdi>}
        {who !== null && <bdi className="block break-words text-secondary">{visible(who)}</bdi>}
      </RowName>
      <Cell of="came">{dayIn(language, came)}</Cell>
      <Cell of="who">{state === 'open' ? <span className="wrap-anywhere">{visible(run.packageTitle ?? run.package)}</span> : decidedAt && t('danger.byAt', { who: personIn(t, decidedBy), at: momentIn(language, Date.parse(decidedAt)) })}</Cell>
    </Row>
  )
}
