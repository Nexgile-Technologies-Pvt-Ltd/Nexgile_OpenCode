/** What the run did before it asked: the last lines of its story, and all of them on request. */
import { useMemo, useState } from 'react'
import { StoryView } from '../../runs/pages/StoryView.tsx'
import { storyOf, type StoryItem } from '../../runs/story.ts'
import type { Times } from '../../runs/times.ts'
import type { RunEventView, RunNames } from '../../runs/types.ts'
import { Words } from '../../runs/words.ts'
import { useAnswer, useConsole } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import type { Approval } from '../words.ts'
import { Section, type InboxPlace } from './parts.tsx'

const LAST = 5
/** What was done before a request does not change any more. */
const NEVER_MS = 24 * 3_600_000

/** The page shows the values that matter above. A note at each line that this role does not see them in the record would only be noise. */
const withoutNotes = (items: readonly StoryItem[]): StoryItem[] => items.map((item) => (item.kind === 'group' ? { ...item, items: withoutNotes(item.items) } : item.values === 'hidden' ? { ...item, values: 'shown' } : item))

export interface BeforeProps {
  place: InboxPlace
  view: Approval
  times: Times
}

export function Before({ place, view, times }: BeforeProps) {
  const { texts } = useConsole()
  const { t } = texts
  const known = useAnswer('approvals.steps', { params: { area: place.area.id, approval: view.id } }, { every: NEVER_MS })
  const [isWhole, setWhole] = useState(false)
  const told = known.data
  const items = useMemo(() => {
    if (!told) return []
    const names: RunNames = { release: null, ...view.names, people: told.people, keys: told.keys }
    return withoutNotes(storyOf(told.events as unknown as RunEventView[], new Words(texts, names, times)))
    // the names of a run stay
  }, [told, texts, times])
  const left = isWhole ? 0 : Math.max(items.length - LAST, 0)
  return (
    <Section title={t('inbox.before')}>
      <KnownPart known={known}>
        {items.length === 0 ? <p className="text-label text-secondary">{t('inbox.before.none')}</p> : null}
        {left > 0 && (
          <Button className="mb-2" onClick={() => setWhole(true)}>
            {t('inbox.before.more', { count: left })}
          </Button>
        )}
        {isWhole && told?.hasEarlier && <p className="mb-2 text-label text-secondary">{t('inbox.before.cut')}</p>}
        <StoryView items={items.slice(left)} times={times} isWhole={false} />
      </KnownPart>
    </Section>
  )
}
