/** On the page with all content rules (GRD-4): what a model judges in this version, in some lines, and the way to the page about it. */
import { useTranslation } from 'react-i18next'
import { SEVERITIES } from '@nexgile/agent-spec/content-rules'
import { written } from '@nexgile/agent-spec/signs'
import { formatList, formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { studioContentRulesPath } from '../paths'
import { asksAnything, asksWhom, followsOf, isSetAsked, ownInWords, questionLines, SETS_WITH_QUESTIONS } from './judged'
import { followsWord } from './judged-words'
import { Card, Fact } from './parts'
import type { Rules } from './rules'
import { lawTitle, roleWord, severityWord } from './severity-words'

/** `slug`: null for an older version, which is only read. */
export function JudgedCard({ rules, slug }: { rules: Rules; slug: string | null }) {
  const { t } = useTranslation()
  const sets = SETS_WITH_QUESTIONS.filter((set) => isSetAsked(rules, set))
  const own = ownInWords(rules)
  const asked = questionLines(rules).filter(({ isAsked }) => isAsked)
  const table = followsOf(rules)
  const whom = asksWhom(rules)
  return (
    <Card
      title={t('studio.contentRules.judged.title')} name="judged"
      aside={slug !== null && <ShellLink href={studioContentRulesPath(slug, { view: 'models' })} className={`${LINK} inline-flex min-h-6 items-center text-label-sm`} {...{ 'data-rules-to-models': '' }}>{t('studio.contentRules.judged.open')}</ShellLink>}
    >
      <p className="text-label-sm text-secondary">{t('studio.contentRules.judged.intro')}</p>
      {!asksAnything(rules) && <p className="text-label-sm" data-rules-none="judged">{t('studio.contentRules.judged.standards.none')}</p>}
      {sets.length > 0 && <Fact name="judged-sets" label={t('studio.contentRules.judged.standards.title')}>{formatList(sets.map((set) => lawTitle(t, set)))}: {t('studio.contentRules.judged.askedCount', { count: asked.length, number: formatNumber(asked.length) })}</Fact>}
      {own.length > 0 && <Fact name="judged-own" label={t('studio.contentRules.judged.own.title')}><span dir="auto">{formatList(own.map(({ name, severity }) => `${written(name)} (${severityWord(t, severity)})`))}</span></Fact>}
      <Fact name="judged-follows" label={t('studio.contentRules.judged.column.follows')}>
        {SEVERITIES.map((severity) => `${severityWord(t, severity)}: ${followsWord(t, table[severity])}`).join(' · ')}{whom !== null && ` · ${t('studio.contentRules.judged.whom')}: ${roleWord(t, whom)}`}
      </Fact>
    </Card>
  )
}
