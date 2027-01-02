/**
 * This Runtime was made from a copy of another one, for example to try an update (docs/agents/copies.md). It looks like the real one and has the same people,
 * so every page says which of the two it is.
 */
import { useTexts } from '../state/console.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { longDateIn } from '../ui/time.ts'

export function IsACopy({ copy: { from, since }, timeZone }: { copy: { from: string; since: string }; timeZone: string }) {
  const { t, language } = useTexts()
  return (
    <section aria-labelledby="is-a-copy">
      <Notice kind="info">
        <h2 id="is-a-copy" className="font-semibold">
          {t('restore.copy.title')}
        </h2>
        <p className="max-w-prose break-words">{t('restore.copy.more', { from: visible(from), since: longDateIn(language, Date.parse(since), timeZone) })}</p>
      </Notice>
    </section>
  )
}
