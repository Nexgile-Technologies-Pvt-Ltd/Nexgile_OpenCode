/** Values that the Runtime still keeps although the settings file does not name their secret any more. Nothing signs in with them, and nobody would find them elsewhere. */
import type { Answer } from '../../api/client.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { whoWords } from '../words.ts'
import { Refused } from './Refused.tsx'

interface LeftBehindProps {
  area: string
  values: Answer<'secrets.list'>['leftBehind']
  mayDelete: boolean
  timeZone: string
  known: Shown<Answer<'secrets.list'>>
}

export function LeftBehind({ area, values, mayDelete, timeZone, known }: LeftBehindProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  return (
    <section aria-labelledby="secrets-left" className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id="secrets-left" className="text-title">
        {t('secrets.left')}
      </h2>
      <p className="mb-2 max-w-prose text-label text-secondary">{t('secrets.left.more')}</p>
      <ul className="divide-y divide-subtle text-label">
        {values.map(({ name, by, at }) => (
          <li key={name} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <span className="min-w-0 wrap-anywhere">
              <strong className="font-semibold">{name}</strong> <span className="text-secondary">{t('secrets.value.by', { who: whoWords(t, by), at: momentIn(language, Date.parse(at), timeZone) })}</span>
            </span>
            {mayDelete && (
              <ReasonDialog
                label={t('secrets.left.delete')}
                named={t('secrets.left.delete.of', { name })}
                confirmLook="danger"
                title={t('secrets.left.delete.title', { name })}
                confirm={t('secrets.left.delete')}
                reasonLabel={t('changes.reason')}
                send={(reason) => client('secrets.delete', { params: { area, secret: name }, body: { reason } })}
                failed={(failure) => <Refused failure={failure} />}
                refresh={() => void known.refresh()}
                at={known.at}
                said={() => t('secrets.said.deleted')}
                onDone={() => void known.refresh()}
                goesAway
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
