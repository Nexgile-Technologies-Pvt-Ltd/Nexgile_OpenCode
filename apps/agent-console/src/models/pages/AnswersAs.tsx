/** Which model answers behind a name, as its maker calls it, since when, and whether another one can come there without a change here (docs/agents/models.md#another-model-behind-the-same-name). */
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { dateIn } from '../../ui/time.ts'
import type { ModelOfRole } from '../draft.ts'
import { namesIn } from '../words.ts'

interface AnswersAsProps {
  known: Pick<ModelOfRole, 'version' | 'moves'>
  timeZone: string
  /** Puts the name that always means this model into the list. Without it there is no button. */
  take?: ((name: string) => void) | undefined
}

export function AnswersAs({ known: { version, moves }, timeZone, take }: AnswersAsProps) {
  const texts = useTexts()
  const { t, language } = texts
  if (!version && !moves) return null
  const stays = moves?.stays ?? null
  return (
    <div className="space-y-1 text-label wrap-anywhere">
      {version && (
        <p className={version.before ? 'font-medium' : 'text-secondary'}>
          {version.before && version.since !== null
            ? t('models.version.changed', { since: dateIn(language, Date.parse(version.since), timeZone), version: visible(version.name), before: visible(version.before.name) })
            : t('models.version', { version: visible(version.name) })}
          {version.others.length > 0 && ` ${t('models.version.others', { others: namesIn(texts, version.others), count: version.others.length })}`}
        </p>
      )}
      {moves && (
        <details className="text-secondary">
          <summary className="cursor-pointer pointer-coarse:py-2">{t(`models.moves.${moves.by}`)}</summary>
          <div className="mt-1 space-y-2 pb-1">
            <p>
              {t(`models.moves.${moves.by}.what`)}
              {stays !== null && ` ${t('models.moves.stays', { stays: visible(stays) })}`}
            </p>
            {stays !== null && take && (
              <Button onClick={() => take(stays)}>{t('models.moves.take', { stays: visible(stays) })}</Button>
            )}
          </div>
        </details>
      )}
    </div>
  )
}
