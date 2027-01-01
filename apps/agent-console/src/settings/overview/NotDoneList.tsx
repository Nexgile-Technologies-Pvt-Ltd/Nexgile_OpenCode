/** What somebody wanted to change and was not done (SEE-6): another administrator refused it, or the setting was changed before anybody had decided. */
import { serverNow } from '@nexgile/ui/server-clock'
import { inWords } from '../../i18n/in-words.ts'
import { timesIn } from '../../runs/times.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { personName, settingName } from '../words.ts'
import { type Asked, pathToChanges, timeQuery, whichQuery } from './asked.ts'
import { RESULT_NAMES } from './words.ts'

export function NotDoneList({ area, asked }: { area: string; asked: Asked }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const known = useAnswer('changes.not_done', { params: { area }, query: { ...timeQuery(asked), ...whichQuery(asked), ...(asked.before && { before: asked.before }) } })
  const { data } = known
  const proposals = data?.proposals ?? []
  const now = new Date(serverNow()).toISOString()
  const times = timesIn(language, data?.timeZone ?? 'UTC', proposals.reduce((first, { at }) => (at < first ? at : first), now), now)
  return (
    <KnownPart known={known} isSecond>
      {proposals.length === 0 ? (
        <Notice>{nothingOn(t, asked.before, t('changes.nothing'))}</Notice>
      ) : (
        <ol className="divide-y divide-subtle rounded-lg border bg-paper">
          {proposals.map(({ id, name, result, by, at, reason, decidedBy, decidedAt, decidedReason }) => (
            <li key={id} aria-labelledby={`not-done-${id}`} className="min-w-0 px-4 py-3 text-label">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <h3 id={`not-done-${id}`} className="min-w-0 text-base font-medium wrap-anywhere">{settingName(texts, name)}</h3>
                <Pill tone={result === 'refused' ? 'bad' : 'none'}>{inWords(t, RESULT_NAMES, result)}</Pill>
              </div>
              <p className="wrap-anywhere text-secondary">{t('changes.over.list.wanted', { who: personName(texts, by), at: times.moment(at) })}</p>
              <p className="wrap-anywhere">{t('changes.reason.is', { reason: visible(reason) })}</p>
              <p className="wrap-anywhere">
                {result === 'refused'
                  ? t('changes.over.list.by', { who: decidedBy ? personName(texts, decidedBy) : t('shell.somebody'), at: times.moment(decidedAt), reason: visible(decidedReason ?? '') })
                  : t('changes.over.list.overtaken', { at: times.moment(decidedAt) })}
              </p>
            </li>
          ))}
        </ol>
      )}
      {data && (
        <ListPages
          label={t('changes.pages')}
          back={asked.before ? { text: t('changes.newestOnes'), go: () => address.go(pathToChanges(area, asked)) } : null}
          on={data.next === null ? null : { text: t('agents.list.more'), go: () => address.go(pathToChanges(area, asked, { before: data.next! })) }}
        />
      )}
    </KnownPart>
  )
}
