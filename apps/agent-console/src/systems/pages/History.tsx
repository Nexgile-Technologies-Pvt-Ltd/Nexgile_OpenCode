/** Who added or changed a connection, connected its account, took it back or gave another secret, as the record of the area says it. */
import { useState } from 'react'
import type { Answer } from '../../api/client.ts'
import type { Texts } from '../../i18n/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'

/** `Adam Admin gave a secret.` */
export function changeWords(t: Texts['t'], { what, by }: Answer<'connections.changes'>['changes'][number]): string {
  // nobody has done it: the Runtime itself, when its time was over
  return what === 'old_secret_ended' && by === null ? t('connections.history.old_secret_over') : t(`connections.history.${what}`, { name: by?.name ? visible(by.name) : t('connections.history.somebody') })
}

/** `timeZone`: of the area. */
export function History({ area, connection, timeZone }: { area: string; connection: string; timeZone: string | undefined }) {
  const { t, language } = useTexts()
  const [before, setBefore] = useState<number | null>(null)
  const known = useAnswer('connections.changes', { params: { area, connection }, query: before === null ? {} : { before } })
  const changes = known.data?.changes ?? []
  return (
    <section aria-labelledby="history">
      <h2 id="history" className="sr-only">
        {t('connections.tab.changes')}
      </h2>
      <KnownPart known={known} isSecond>
        {changes.length === 0 ? (
          <p>{nothingOn(t, before, t('connections.history.none'))}</p>
        ) : (
          <ol className="max-w-3xl divide-y divide-subtle rounded-lg border bg-paper">
            {changes.map((one) => (
              <li key={one.number} className="flex flex-wrap justify-between gap-x-4 px-4 py-3 text-label">
                <span className="min-w-0 break-words">{changeWords(t, one)}</span>
                <time dateTime={one.at} className="text-secondary">
                  {momentIn(language, Date.parse(one.at), timeZone)}
                </time>
              </li>
            ))}
          </ol>
        )}
        <ListPages
          label={t('connections.history.pages')}
          back={before === null ? null : { text: t('connections.history.newest'), go: () => setBefore(null) }}
          on={known.data?.more ? { text: t('connections.history.older'), go: () => setBefore(changes.at(-1)!.number) } : null}
        />
      </KnownPart>
    </section>
  )
}
