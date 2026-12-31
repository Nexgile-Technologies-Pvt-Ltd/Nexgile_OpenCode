/** What an area begins with that is made from now on, and what this one began with (RDY-2, #2128; docs/agents/new-parts.md#on-from-the-start). */
import { ON_FROM_THE_START, PART_FROM_START } from '@nexgile/agent-spec/parts'
import { useId } from 'react'
import { useTexts } from '../../state/console.tsx'
import { titleOf } from '../title.ts'
import { type PartNow, titlesOf } from '../words.ts'

/** Those that need nothing and send nothing away. */
const FIRST = Object.entries(PART_FROM_START).flatMap(([name, step]) => (step === 1 ? [name] : []))

export function FromStart({ all, began }: { all: ReadonlyMap<string, PartNow>; began: readonly string[] }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const first = FIRST.filter((name) => all.has(name)).sort((one, other) => titleOf(texts, one).localeCompare(titleOf(texts, other), texts.language))
  const since = ON_FROM_THE_START[1]
  return (
    <section aria-labelledby={id} data-from-start className="max-w-2xl min-w-0 space-y-2 rounded-lg border bg-paper px-4 py-3.5">
      <h2 id={id} className="font-semibold">
        {t('newParts.start.title')}
      </h2>
      <p>
        {t('newParts.start.which', { count: first.length, parts: titlesOf(texts, first) })} {began.length > 0 ? t('newParts.start.began', { count: began.length }) : t('newParts.start.none')}
      </p>
      <progress aria-label={t('newParts.start.count', { count: first.length, all: all.size })} value={first.length} max={Math.max(all.size, 1)} className="block h-2 w-full accent-(--accent-solid)" />
      <p className="text-label text-secondary">
        {t('newParts.start.count', { count: first.length, all: all.size })} · {since === null ? t('newParts.start.prepared') : t('newParts.start.since', { release: since })}
      </p>
    </section>
  )
}
