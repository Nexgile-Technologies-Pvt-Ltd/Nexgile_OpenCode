/**
 * Whom a breaking change touches, under the change (IMP-4 step 4): the calls in code that have to change, those whose code
 * does not say, and the callers outside, each with whom to tell.
 */
import { useTranslation } from 'react-i18next'
import type { ApiTouched } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { CallPlace } from './ApiCallersView'
import { dayWords } from './model'
import { TAG } from './parts'

type Numbers = Pick<ApiTouched, 'inside' | 'maybe' | 'outside'>

/** "Breaks 2 calls in code. May break 1 more call. 3 callers outside use the route." Empty when nobody is known. */
export function touchedWords({ inside, maybe, outside }: Numbers, t: Translate): string[] {
  return [
    ...(inside > 0 ? [t('specs.apiCallers.touched.inside', { count: inside, calls: formatNumber(inside) })] : []),
    ...(maybe > 0 ? [t(inside > 0 ? 'specs.apiCallers.touched.maybeMore' : 'specs.apiCallers.touched.maybe', { count: maybe, calls: formatNumber(maybe) })] : []),
    ...(outside > 0 ? [t('specs.apiCallers.touched.outside', { count: outside, callers: formatNumber(outside) })] : []),
  ]
}

/** Why a call that uses the route is not touched by the change, or only perhaps. */
const REACH_KEYS = { field: 'specs.apiCallers.touched.readsField', send: 'specs.apiCallers.touched.sendsField', route: null } as const

export function ChangeCallers({ touched, isCodeKnown }: { touched: ApiTouched; isCodeKnown: boolean }) {
  const { t } = useTranslation()
  const { reach, calls, callers, hidden } = touched
  const words = touchedWords(touched, t)
  const why = isCodeKnown && reach.name !== null ? REACH_KEYS[reach.kind] : null
  const isUnsearched = isCodeKnown && !touched.isSearched
  const left = touched.inside + touched.maybe + touched.outside - calls.length - callers.length
  return (
    <div className="mt-1 flex min-w-0 flex-col gap-1 border-s-2 border-border ps-2 text-label-sm" data-api-touched={`${touched.inside}/${touched.maybe}/${touched.outside}`}>
      <p className={words.length > 0 ? 'font-medium' : 'text-foreground/70'}>{words.length > 0 ? words.join(' ') : t(isUnsearched ? 'specs.apiCallers.touched.notSearched' : 'specs.apiCallers.touched.nobody')}</p>
      {isUnsearched && words.length > 0 && <p className="text-foreground/70">{t('specs.apiCallers.touched.notSearched')}</p>}
      {why && <p className="text-foreground/70 wrap-anywhere">{t(why, { field: reach.name })}</p>}
      {calls.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-1">
          {calls.map((call, i) => (
            <li key={i} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5" data-api-touched-call={`${call.file}:${call.line}`} data-touched={call.isTouched}>
              <bdi className="min-w-0 wrap-anywhere">{call.repository}</bdi>
              <CallPlace call={call} />
              {call.isTouched === 'maybe' && <span className={`${TAG} border-border`}>{t('specs.apiCallers.touched.maybeTag')}</span>}
              {call.owners.length > 0 && <span className="min-w-0 text-foreground/70 wrap-anywhere">{t('specs.apiCallers.owners', { owners: formatList(call.owners) })}</span>}
            </li>
          ))}
        </ul>
      )}
      {callers.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-1">
          {callers.map((caller, i) => (
            <li key={i} className="min-w-0 wrap-anywhere" data-api-touched-caller={caller.name}>
              <bdi className="font-medium">{caller.name}</bdi>
              {caller.lastSeen && <span className="text-foreground/70"> · {t('specs.apiCallers.lastSeen', { day: dayWords(caller.lastSeen) })}</span>}
              {caller.contact && <> · {t('specs.apiCallers.contact', { contact: caller.contact })}</>}
            </li>
          ))}
        </ul>
      )}
      {left > 0 && <p className="text-foreground/70">{t('specs.apiCallers.touched.more', { count: left, callers: formatNumber(left) })}</p>}
      {hidden > 0 && <p className="text-foreground/70">{t('specs.apiCallers.code.hidden', { count: hidden, calls: formatNumber(hidden) })}</p>}
    </div>
  )
}
