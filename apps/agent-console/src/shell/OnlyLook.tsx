/** This Runtime is a copy of the real one from before, beside it, and people look into it before it takes its place (docs/agents/hosted-runtime.md#back-to-a-moment). */
import { useTexts } from '../state/console.tsx'
import { Notice } from '../ui/Notice.tsx'

export function OnlyLook() {
  const { t } = useTexts()
  return (
    <section aria-labelledby="only-look">
      <Notice kind="info">
        <h2 id="only-look" className="font-semibold">
          {t('restore.look.title')}
        </h2>
        <p className="max-w-prose">{t('restore.look.more')}</p>
      </Notice>
    </section>
  )
}
