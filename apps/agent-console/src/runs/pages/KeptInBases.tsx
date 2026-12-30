/** What the steps of a run have put into knowledge bases and taken out of them, with the way to each document and how far it is. */
import { basePath, documentPath } from '../../knowledge/address.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { Answer } from '../../api/client.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill, type PillTone } from '../../ui/Pill.tsx'

type Kept = NonNullable<Answer<'runs.get'>['knowledge']>[number]
/** One stands close below the other. */
const LINK = 'inline-flex min-h-6 max-w-full items-center underline underline-offset-2 wrap-anywhere pointer-coarse:min-h-11'
/** One step may bring 200 documents. The rest stands in the base. */
export const MOST_NAMED = 5
const STATES: Record<Kept['state'], [PillTone, TextKey]> = {
  reads: ['info', 'runs.kept.state.reads'], waits: ['info', 'runs.kept.state.waits'], answers: ['good', 'runs.kept.state.answers'], refused: ['bad', 'runs.kept.state.refused'],
  unreadable: ['bad', 'runs.kept.state.unreadable'], replaced: ['none', 'runs.kept.state.replaced'], gone: ['none', 'runs.kept.state.gone'],
}

export interface KeptInBasesProps {
  area: string
  kept: readonly Kept[]
}

export function KeptInBases({ area, kept }: KeptInBasesProps) {
  const { t } = useTexts()
  return (
    <ul className="space-y-2">
      {kept.map(({ step, base, baseTitle, state, version, count, documents, mayOpen }) => {
        const isOut = state === 'answers' && documents.length > 0 && documents.every(({ what }) => what === 'remove')
        const [tone, words]: [PillTone, TextKey] = isOut ? ['good', 'runs.kept.state.out'] : STATES[state]
        const inBase = t('runs.kept.in', { base: visible(baseTitle ?? base) })
        // whoever may not see the documents hears how many there are
        const more = count - Math.min(documents.length, MOST_NAMED)
        return (
          <li key={step} data-kept-in={base}>
            {documents.slice(0, MOST_NAMED).map(({ name, title, what }) => (
              <span key={name} className="block wrap-anywhere">
                {what === 'remove' ? (
                  t('runs.kept.out', { title: visible(title ?? name) })
                ) : mayOpen && (state === 'answers' || state === 'waits') ? (
                  <Link to={documentPath(area, base, { name, ...(state === 'waits' && { version }) })} className={LINK}>
                    <bdi>{visible(title ?? name)}</bdi>
                  </Link>
                ) : (
                  <bdi>{visible(title ?? name)}</bdi>
                )}
              </span>
            ))}
            {more > 0 && <span className="block">{t(documents.length === 0 ? 'runs.kept.count' : 'runs.kept.more', { count: more })}</span>}
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {mayOpen && baseTitle !== null ? (
                <Link to={basePath(area, base)} className={`text-secondary ${LINK}`}>
                  {inBase}
                </Link>
              ) : (
                <span className="text-secondary wrap-anywhere">{inBase}</span>
              )}
              <Pill tone={tone}>{t(words, { version: version ?? 0 })}</Pill>
            </span>
          </li>
        )
      })}
    </ul>
  )
}
