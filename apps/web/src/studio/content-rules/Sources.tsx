/**
 * Every sentence of an answer rests on a source, for all agents (SAF-5): how many of them need one, and what follows with fewer. And what follows when an answer
 * says that something was done, and nothing shows it, or leaves out something that was asked (docs/agents/sources-of-answers.md#what-was-done).
 */
import { useTranslation } from 'react-i18next'
import { BELOW, type Below, USUAL_LEAST } from '@nexgile/agent-spec/schema'
import { Card, type CardProps, Choice, Fact } from './parts'
import { askedOf, sourcesOf, withAsked, withSources, withWork, workOf } from './rules'
import { askedWord, belowWord, leastWord, workWord } from './words'

/** Another share comes from a version that somebody has written elsewhere, and stays until it is changed. */
const SHARES = ['0.5', '0.6', '0.7', USUAL_LEAST, '0.9', '0.95', '1']

export function Sources({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const asks = sourcesOf(rules)
  const agents = t('studio.contentRules.sources.agents')
  const shares = asks && !SHARES.some((share) => Number(share) === Number(asks.least)) ? [...SHARES, asks.least].toSorted((a, b) => Number(a) - Number(b)) : SHARES
  return (
    <Card title={t('studio.contentRules.sources.title')} name="sources">
      <p className="text-label-sm text-secondary">{t('studio.contentRules.sources.about')}</p>
      {edit ? (
        <Choice<Below | 'agents'>
          name="sources" label={t('studio.contentRules.sources.below')} value={asks?.below ?? 'agents'} isLong options={[['agents', agents] as const, ...BELOW.map((below) => [below, belowWord(t, below)] as const)]}
          onChange={(below) => edit.choose(withSources(below === 'agents' ? null : { below }))}
        />
      ) : <Fact name="sources" label={t('studio.contentRules.sources.below')}>{asks ? belowWord(t, asks.below) : agents}</Fact>}
      {asks && (edit ? (
        <Choice name="sources-least" label={t('studio.contentRules.sources.least')} value={shares.find((share) => Number(share) === Number(asks.least))!} options={shares.map((share) => [share, leastWord(t, share)] as const)} onChange={(least) => edit.choose(withSources({ least }))} />
      ) : <Fact name="sources-least" label={t('studio.contentRules.sources.least')}>{leastWord(t, asks.least)}</Fact>)}
    </Card>
  )
}

export function WorkInAnswers({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const asks = workOf(rules)
  const agents = t('studio.contentRules.sources.agents')
  return (
    <Card title={t('studio.contentRules.work.title')} name="what-was-done">
      <p className="text-label-sm text-secondary">{t('studio.contentRules.work.about')}</p>
      {edit ? (
        <Choice<Below | 'agents'>
          name="what-was-done" label={t('studio.contentRules.work.below')} value={asks?.below ?? 'agents'} isLong options={[['agents', agents] as const, ...BELOW.map((below) => [below, workWord(t, below)] as const)]}
          onChange={(below) => edit.choose(withWork(below === 'agents' ? null : { below }))}
        />
      ) : <Fact name="what-was-done" label={t('studio.contentRules.work.below')}>{asks ? workWord(t, asks.below) : agents}</Fact>}
    </Card>
  )
}

export function AskedInAnswers({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const asks = askedOf(rules)
  const agents = t('studio.contentRules.sources.agents')
  return (
    <Card title={t('studio.contentRules.asked.title')} name="what-was-asked">
      <p className="text-label-sm text-secondary">{t('studio.contentRules.asked.about')}</p>
      {edit ? (
        <Choice<Below | 'agents'>
          name="what-was-asked" label={t('studio.contentRules.asked.below')} value={asks?.below ?? 'agents'} isLong options={[['agents', agents] as const, ...BELOW.map((below) => [below, askedWord(t, below)] as const)]}
          onChange={(below) => edit.choose(withAsked(below === 'agents' ? null : { below }))}
        />
      ) : <Fact name="what-was-asked" label={t('studio.contentRules.asked.below')}>{asks ? askedWord(t, asks.below) : agents}</Fact>}
    </Card>
  )
}
