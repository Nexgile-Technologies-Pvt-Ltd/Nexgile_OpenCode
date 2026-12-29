/** Every sentence of an answer rests on a source, for all agents (SAF-5): how many of them need one, and what follows with fewer. */
import { useTranslation } from 'react-i18next'
import { BELOW, type Below, USUAL_LEAST } from '@nexgile/agent-spec/schema'
import { Card, type CardProps, Choice, Fact } from './parts'
import { sourcesOf, withSources } from './rules'
import { belowWord, leastWord } from './words'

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
