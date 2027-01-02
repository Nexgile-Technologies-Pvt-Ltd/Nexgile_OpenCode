/**
 * Which rules ask people most. Whoever is asked four hundred times and says yes four hundred times does not read the next one either, so here stand the numbers to change that rule
 * (docs/agents/approvals.md, "A rule that asks too often"). They are about rules: nobody reads here who decided, or how long it took them.
 */
import { moneyIn } from '@nexgile/agent-spec/values'
import type { Answer } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { visible } from '../../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { Tabs } from '../../ui/Tabs.tsx'
import { askerOf } from '../asker.ts'
import { hintOf } from '../asked-often.ts'
import type { PackageNames } from '../words.ts'
import { Section, type InboxPlace } from './parts.tsx'

type Rule = Answer<'approvals.asked_often'>['rules'][number]
const PERIODS = [30, 90, 366] as const

export function AskedOften({ place: { area } }: { place: InboxPlace }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query().get('days')
  const days = PERIODS.find((one) => String(one) === asked) ?? 90
  const known = useAnswer('approvals.asked_often', { params: { area: area.id }, query: { days } })
  const here = areaPath(area.id, 'inbox', 'asked-often')
  return (
    <Page title={t('inbox.often.title')} known={known}>
      <div className="max-w-3xl space-y-6">
        <p className="max-w-prose">{t('inbox.often.intro')}</p>
        <Tabs label={t('inbox.often.time')} tabs={PERIODS.map((one) => ({ to: one === 90 ? here : `${here}?days=${one}`, name: t(one === 366 ? 'inbox.often.year' : 'inbox.often.days', { number: one }), isShown: one === days }))} />
        {known.data?.isCut && <p>{t('inbox.often.cut', { number: known.data.counted })}</p>}
        {known.data?.rules.length === 0 && <Notice>{t('inbox.often.none')}</Notice>}
        {known.data?.rules.map((rule) => <OneRule key={`${rule.package}/${rule.workflow}/${rule.rule}`} rule={rule} />)}
        {known.data && known.data.rules.length > 0 && <p className="max-w-prose text-label text-secondary">{t('inbox.often.where')}</p>}
        <p>
          <Link to={areaPath(area.id, 'inbox')} className="underline underline-offset-2">{t('inbox.toList')}</Link>
        </p>
      </div>
    </Page>
  )
}

function OneRule({ rule }: { rule: Rule }) {
  const texts = useTexts()
  const { t, language } = texts
  const { asked, yes, no, wanted, nobody, withdrawn, waiting, amounts } = rule
  const [, id = ''] = rule.rule.split(/:(.*)/s)
  const named = rule.title === null ? {} : { title: rule.title }
  // the sentence of the page of an approval, with the one name that it needs
  const names = { tools: rule.title === null ? {} : { [rule.rule]: named }, rules: rule.title === null ? {} : { [id]: named } } as unknown as PackageNames
  const hint = hintOf(rule)
  const rest = [
    wanted > 0 && t('inbox.often.wanted', { count: wanted }),
    nobody > 0 && t('inbox.often.nobody', { count: nobody }),
    withdrawn > 0 && t('inbox.often.withdrawn', { count: withdrawn }),
    waiting > 0 && t('inbox.often.waiting', { count: waiting }),
  ].filter((one) => one !== false)
  const where = [rule.packageTitle ?? rule.package, rule.workflowTitle ?? rule.workflow]
  return (
    <Section title={askerOf(texts, rule.rule, names)}>
      <div className="space-y-3">
        <p className="text-label break-words text-secondary">{[...new Set(where.map(visible))].join(' · ')}</p>
        {rule.when !== null && (
          <p className="text-label break-words">
            {t('inbox.why.when')} <code className="font-mono text-mono-ui">{visible(rule.when)}</code>
          </p>
        )}
        <p>
          <span className="font-semibold">{t('inbox.often.asked', { count: asked })}</span> {t('inbox.often.said', { yes, no })}
        </p>
        {rest.length > 0 && <p className="text-label text-secondary">{rest.join(' ')}</p>}
        {hint?.kind === 'limit' && <Notice>{t('inbox.often.hint.limit', { amount: moneyIn(language, { value: hint.upTo, currency: hint.currency }), decided: hint.decided, left: hint.left, all: hint.all })}</Notice>}
        {hint?.kind === 'all' && <Notice>{t('inbox.often.hint.all', { number: hint.all })}</Notice>}
        {amounts.map(({ currency, steps }) => <Amounts key={currency} currency={currency} steps={steps} />)}
      </div>
    </Section>
  )
}

function Amounts({ currency, steps }: Rule['amounts'][number]) {
  const { t, language } = useTexts()
  const all = steps.at(-1)!.decided
  return (
    <Table
      label={t('inbox.often.amounts', { currency: visible(currency) })}
      look="small"
      columns={[{ id: 'upTo', name: t('inbox.often.upTo') }, { id: 'decided', name: t('inbox.often.fewer') }, { id: 'no', name: t('inbox.often.no') }]}
    >
      {steps.map(({ upTo, decided, no }) => (
        <Row key={upTo}>
          <RowName className="font-medium tabular-nums">
            {/* without the line of the titles above it, on a phone, an amount alone says nothing */}
            <span className="font-normal @sm:hidden">{t('inbox.often.upTo')} </span>
            <span className="whitespace-nowrap">{moneyIn(language, { value: upTo, currency })}</span>
          </RowName>
          <Cell of="decided" className="tabular-nums">{decided === all ? t('inbox.often.every', { number: all }) : t('inbox.often.of', { number: decided, all })}</Cell>
          <Cell of="no" className={`tabular-nums ${no > 0 ? 'font-semibold' : ''}`}>{no}</Cell>
        </Row>
      ))}
    </Table>
  )
}
