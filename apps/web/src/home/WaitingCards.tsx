/** What waits for the person: the first three as cards with the one thing to do, the others as rows below them. */
import { CircleCheck, CircleX, ExternalLink, UsersRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { OrgHomeWaitingEntry } from '@nexgile/platform-client'
import { nameProps } from '../shell/display'
import { ShellLink } from '../shell/ShellLink'
import { PRODUCTS } from './products'
import { waitingWords, type WaitingWords } from './waiting-words'

/** Cards beside each other in a wide window. */
const CARDS = 3

/** Whose the thing is: a product, or the organisation itself. */
const PLACES = { ...PRODUCTS, people: { Icon: UsersRound, name: 'web.home.waiting.people' } } as const

export const waitingId = (entry: OrgHomeWaitingEntry): string => {
  switch (entry.kind) {
    case 'approval': return `approval:${entry.projectKey}:${entry.specSlug}:${entry.phase}`
    case 'release': return `release:${entry.releaseId}`
    case 'run': case 'pull_request': return `${entry.kind}:${entry.runId}`
    case 'chat': return `chat:${entry.workspaceId}:${entry.threadId}`
    case 'questions': return `questions:${entry.setId}`
    case 'automation': return `automation:${entry.runId}:${entry.at}`
    case 'comments': return `comments:${entry.threadId}`
    case 'join_requests': return 'join_requests'
    case 'role_requests': return 'role_requests'
    case 'budget_requests': return 'budget_requests'
  }
}

function Act({ action, product, plain }: { action: WaitingWords['action']; product: string; plain?: boolean }) {
  const { t } = useTranslation()
  const className = plain ? 'home-act' : 'home-button'
  if (!action.external) return <ShellLink href={action.href} className={className} data-area={product} data-home-act="">{t(action.key)}</ShellLink>
  return (
    <a href={action.href} target="_blank" rel="noopener noreferrer" className={className} data-area={product} data-home-act="">
      {t(action.key)}
      <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
      <span className="sr-only">{t('web.home.waiting.newTab')}</span>
    </a>
  )
}

export function WaitingCards({ entries, total, orgSlug, now }: { entries: readonly OrgHomeWaitingEntry[]; total: number; orgSlug: string; now: number }) {
  const { t } = useTranslation()
  const all = entries.map(entry => ({ id: waitingId(entry), kind: entry.kind, words: waitingWords(entry, orgSlug, now) }))
  const rest = all.slice(CARDS)
  const more = total - entries.length
  return (
    <section aria-label={t('web.home.waiting.label')} data-home-waiting={total}>
      <ul className="home-waiting" data-count={Math.min(all.length, CARDS)}>
        {all.slice(0, CARDS).map(({ id, kind, words }) => {
          const { Icon, name } = PLACES[words.product]
          const title = t(words.title.key, words.title.values)
          return (
            <li key={id} className="home-wait" data-area={words.product} data-home-wait={kind}>
              <p className="home-product-name"><Icon aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />{t(name)}</p>
              <h2 {...nameProps(title, 300)} />
              <div className="home-wait-body">
                <ul>
                  {words.lines.map(line => (
                    <li key={line.key} data-mark={line.mark}>
                      {line.mark === 'good' && <CircleCheck aria-hidden="true" className="size-4 shrink-0" />}
                      {line.mark === 'bad' && <CircleX aria-hidden="true" className="size-4 shrink-0" />}
                      <span>{t(line.key, line.values)}</span>
                    </li>
                  ))}
                </ul>
                <Act action={words.action} product={words.product} />
              </div>
            </li>
          )
        })}
      </ul>
      {rest.length > 0 && (
        <ul className="home-panel home-rest" data-home-rest="">
          {rest.map(({ id, kind, words }) => {
            const { Icon } = PLACES[words.product]
            const title = t(words.title.key, words.title.values)
            return (
              <li key={id} data-home-wait={kind}>
                <span className="home-mark" data-area={words.product}><Icon aria-hidden="true" className="size-4" /></span>
                <span className="min-w-0 flex-1">
                  <b {...nameProps(title, 300)} />
                  <small>{t(words.lines[0]!.key, words.lines[0]!.values)}</small>
                </span>
                <Act action={words.action} product={words.product} plain />
              </li>
            )
          })}
        </ul>
      )}
      {more > 0 && <p className="home-more">{t('web.home.waiting.more', { count: more })}</p>}
    </section>
  )
}
