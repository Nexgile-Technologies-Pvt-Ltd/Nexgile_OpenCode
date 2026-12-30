/** One card for each agent whose work is judged: its score, by how much it changed, and of how many runs that is. A press shows its days and runs below. */
import { Link } from '../../ui/Link.tsx'
import { useTexts } from '../../state/console.tsx'
import { type AgentScore, agentName, type Badge, badgesOf, HIGHEST, keyOf, scoreIn } from '../words.ts'

const TONES: Record<Badge['tone'], string> = { bad: 'bg-destructive-tint text-destructive', good: 'bg-success-tint text-success', waiting: 'bg-info-tint text-info', plain: 'bg-fill-selected text-secondary' }

export const BadgeMark = ({ badge: { text, more, tone } }: { badge: Badge }) => (
  <span className={`rounded-full px-2.5 py-0.5 text-label font-medium ${TONES[tone]}`}>
    {text}
    {more !== null && <span className="sr-only"> {more}</span>}
  </span>
)

export interface AgentCardsProps {
  /** Those that are shown. */
  agents: readonly AgentScore[]
  /** All of the area, by which a name is told from another one. */
  all: readonly AgentScore[]
  today: string
  shown: AgentScore | undefined
  pathOf(agent: AgentScore): string
  /** Somebody pressed a card, which can be the one that is shown. */
  onOpen(): void
}

export function AgentCards({ agents, all, today, shown, pathOf, onOpen }: AgentCardsProps) {
  const texts = useTexts()
  const { t, language } = texts
  return (
    <ul data-tour-at="scored" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {agents.map((one) => {
        const isShown = one === shown
        return (
          <li key={keyOf(one)} className={`relative flex min-w-0 flex-col rounded-lg border bg-paper px-4 py-3.5 hover:bg-fill-hover ${isShown ? 'border-accent ring-1 ring-accent' : ''}`}>
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <h2 className="min-w-0 font-semibold wrap-anywhere">
                {/* the whole card is the link, and its name is that of the agent */}
                <Link to={pathOf(one)} onClick={onOpen} aria-current={isShown ? 'true' : undefined} className="after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-focus">
                  {agentName(texts, one, all)}
                </Link>
              </h2>
              <span className="flex flex-wrap gap-1">
                {badgesOf(texts, one, today).map((badge) => (
                  <BadgeMark key={badge.text} badge={badge} />
                ))}
              </span>
            </div>
            {one.average === null ? (
              <p className="mt-1 text-label-lg font-semibold text-secondary">{t('quality.card.none')}</p>
            ) : (
              <p className="mt-1">
                <span className="text-3xl font-semibold tabular-nums">{scoreIn(language, one.average)}</span> <span className="text-label font-medium text-secondary">{t('quality.card.of', { most: HIGHEST })}</span>
              </p>
            )}
            <p className="mt-1 text-label text-secondary">{countText(texts, one)}</p>
          </li>
        )
      })}
    </ul>
  )
}

function countText({ t }: ReturnType<typeof useTexts>, { setting, runs, judged, newest, average, isUnsure }: AgentScore): string {
  const count = t('quality.card.judged', { count: judged, runs })
  if (setting === null) return `${count}. ${t('quality.card.over')}`
  if (isUnsure) return `${count}. ${t('quality.card.unsure')}`
  if (average !== null) return count
  return newest === null ? t('quality.card.first') : runs === 0 ? t('quality.card.noRuns') : count
}
