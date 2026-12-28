/** Which chat program somebody wants to add, where several are left. */
import { useEffect, useRef } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { KnownPart } from '../../ui/Page.tsx'

/** In the address of the page, where the chat program stands otherwise. */
export const NEW = 'new'

export function ChooseChannel({ area, pathTo }: { area: AreaOfMe; pathTo(channel: string): string }) {
  const { t } = useTexts()
  const known = useAnswer('channels.list', { params: { area: area.id } })
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  return (
    <section aria-labelledby="choose-channel" className="min-w-0 space-y-3 rounded-lg border bg-paper p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 ref={heading} tabIndex={-1} id="choose-channel" className="min-w-0 text-title break-words">
          {t('channels.choose')}
        </h2>
        <LinkButton to={pathTo('')}>{t('channels.close')}</LinkButton>
      </div>
      <KnownPart known={known} isSecond>
        {known.data?.others.length === 0 && <p>{t('channels.choose.none')}</p>}
        <ul className="divide-y divide-subtle">
          {known.data?.others.map(({ channel, title }) => (
            <li key={channel} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="font-medium">{title}</span>
              <LinkButton to={pathTo(channel)} aria-label={t('channels.add.of', { channel: title })}>
                {t('channels.choose.this')}
              </LinkButton>
            </li>
          ))}
        </ul>
      </KnownPart>
    </section>
  )
}
