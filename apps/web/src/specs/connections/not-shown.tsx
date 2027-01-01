/** What of the connections does not show: what is hidden from this person, and what could not be read just now. */
import { Lock } from 'lucide-react'
import type { Connections } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { PART_KEYS, type WordsAt } from './connections-model'

export function HiddenConnections({ count, words: { t } }: { count: number; words: WordsAt }) {
  return (
    <p className="flex items-center gap-2 px-4 py-3 text-muted-foreground" data-connections-hidden={count}>
      <Lock aria-hidden="true" className="size-4 shrink-0" />
      {t('specs.connections.hidden', { count })}
    </p>
  )
}

/** What could not be read just now, and what is not for this person. */
export function MissingConnections({ answer, words: { t, locale }, onRetry, isReading }: { answer: Pick<Connections, 'missing' | 'closed'>; words: WordsAt; onRetry(): void; isReading: boolean }) {
  const [missing, closed] = [answer.missing, answer.closed].map((parts) => parts.map((part) => t(PART_KEYS[part]))) as [string[], string[]]
  return (
    <div className="connections-notes">
      {missing.length > 0 && (
        <div data-connections-missing={missing.length}>
          <Notice>
            <span className="flex flex-wrap items-center gap-2">
              {t('specs.connections.missing', { parts: formatList(missing, { locale }) })}
              <SecondaryButton onClick={onRetry} disabled={isReading}>{t('specs.project.retry')}</SecondaryButton>
            </span>
          </Notice>
        </div>
      )}
      {closed.length > 0 && <p className="text-muted-foreground" data-connections-closed={closed.length}>{t('specs.connections.closed', { parts: formatList(closed, { locale }) })}</p>}
    </div>
  )
}
