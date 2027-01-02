/** The small sign at a box where one writes, the part of a chat's cost that counts for one's own budget (CTL-12), and asking for more in a chat that waits (CTL-2; docs/cloud/budgets.md). */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Gauge } from 'lucide-react'
import type { OwnUseOfChat, SpendWork } from '@nexgile/platform-client'
import { budgetAmount } from '@nexgile/shared/budgets'
import type { HostCostOf, HostOwnUse } from '@/host/types'
import { serverNow } from '../server-clock'
import { useSetFlag } from '../shell/flags'
import { platform } from '../shell/platform'
import { useSession } from '../shell/session'
import { ShellLink } from '../shell/ShellLink'
import { AskInChat } from './AskForMore'
import { BUDGETS_FLAG, renewWords, usd, type Say } from './model'
import { ownBudgets, signOf } from './own-use'
import { useDrawnEachMinute } from '../shell/use-now'

const LEFT_KEYS = {
  own: { day: 'web.budgets.sign.left.day', week: 'web.budgets.sign.left.week', month: 'web.budgets.sign.left.month' },
  shared: { day: 'web.budgets.sign.leftOfGroup.day', week: 'web.budgets.sign.leftOfGroup.week', month: 'web.budgets.sign.leftOfGroup.month' },
} as const

interface SignProps {
  orgId: string
  slug: string
  /** The kinds of work that this box starts: a budget for something else has nothing to say here. */
  works: readonly SpendWork[]
  /** Little room: the amount without a word. */
  isCompact?: boolean
  /** An answer is being written: when it ends, what is left is read again. */
  isWorking?: boolean
  className?: string
}

/** Nothing for a guest, who has no use of their own to look at, and while the switch is off. */
export function UseSign(props: SignProps) {
  const { session } = useSession()
  return session?.memberships.some(m => m.orgId === props.orgId) ? <SignOfMember {...props} isQuiet={session.user.quietUseSign ?? false} /> : null
}

function SignOfMember(props: SignProps & { isQuiet: boolean }) {
  return useSetFlag(BUDGETS_FLAG, props.orgId) ? <Sign {...props} /> : null
}

function Sign({ orgId, slug, works, isCompact = false, isWorking = false, className = '', isQuiet }: SignProps & { isQuiet: boolean }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const own = useSyncExternalStore(ownBudgets.subscribe, () => ownBudgets.of(orgId), () => null)
  useEffect(() => ownBudgets.watch(orgId), [orgId])
  const wasWorking = useRef(isWorking)
  useEffect(() => {
    if (wasWorking.current && !isWorking) void ownBudgets.readAfter(orgId)
    wasWorking.current = isWorking
  }, [isWorking, orgId])
  const sign = own && signOf(own, works, isQuiet)
  if (!sign) return null
  const locale = i18n.language || 'en'
  const left = usd(sign.leftUsd, locale, t)
  const words = sign.isEnd
    ? t('web.budgets.sign.end', { renew: renewWords(sign.resetsAt, sign.timeZone, locale, t, serverNow()) })
    : t(LEFT_KEYS[sign.isShared ? 'shared' : 'own'][sign.period], { left, amount: budgetAmount(sign.amountUsd!, locale) })
  // on a phone it stands between the buttons of the field: there is room for an amount, not for two words
  const shown = isCompact ? left : sign.isEnd ? t('web.budgets.sign.none') : t('web.budgets.sign.short', { left })
  // the name of a link holds the words that are seen on it, so that it can be pressed by saying them
  // (the 0 that is left is not the one of 12:00)
  const name = ` ${words} `.includes(` ${shown} `) ? words : t('web.budgets.sign.named', { shown, words })
  return (
    <ShellLink
      href={`/account/usage?space=${encodeURIComponent(slug)}`}
      className={`inline-flex h-7 shrink-0 pointer-coarse:min-h-11 items-center gap-1 rounded-full px-2 text-caption font-medium tabular-nums no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${sign.isEnd ? 'bg-destructive/10 text-destructive' : 'bg-info/10 text-foreground'} ${className}`}
      title={words}
      aria-label={t('web.budgets.sign.open', { words: name })}
      data-use-sign={sign.isEnd ? 'end' : 'warned'}
    >
      <Gauge aria-hidden="true" className="size-3.5" />
      <span>{shown}</span>
    </ShellLink>
  )
}

/** More than this is seen beside a cost that is written with two places. */
const SEEN_USD = 0.005

/**
 * Nothing where the platform knows nothing of it: the cost beside it would be denied. `cost`: that one, which holds the answers alone. The budget has also what
 * is asked beside them and what was stopped, so it can be more, and then it is no part "of this".
 */
export function partWords(use: OwnUseOfChat, cost: number | undefined, locale: string, say: Say): string | null {
  if (!use.isKnown) return null
  if (use.usedUsd === 0) return say('web.budgets.part.none')
  const isMore = cost !== undefined && use.usedUsd - cost >= SEEN_USD
  return say(isMore ? 'web.budgets.part.more' : 'web.budgets.part.some', { used: usd(use.usedUsd, locale, say), today: usd(use.todayUsd, locale, say) })
}

/** A workspace reports a cost a moment after it shows it. */
const REPORTED_MS = 5_000

function Part({ orgId, workspaceId, of, cost, className = '' }: { orgId: string; workspaceId: string; of: HostCostOf; cost?: number; className?: string }) {
  const { t, i18n } = useTranslation()
  const [use, setUse] = useState<OwnUseOfChat | null>(null)
  const key = JSON.stringify(of)
  useEffect(() => {
    let isOver = false
    // what cannot be read is not said: the cost itself stands beside it
    const read = () => void platform.call('budgets.chat', { params: { orgId }, query: { workspaceId, ...(JSON.parse(key) as HostCostOf) } }).then((answer) => { if (!isOver) setUse(answer) }, () => undefined)
    read()
    const again = setTimeout(read, REPORTED_MS)
    return () => {
      isOver = true
      clearTimeout(again)
    }
  }, [orgId, workspaceId, key, cost])
  const words = use && partWords(use, cost, i18n.language || 'en', t)
  return words ? <p className={`text-label-sm text-tertiary ${className}`} data-own-part={use.usedUsd}>{words}</p> : null
}

const WORKS: Readonly<Record<'chat' | 'thread', readonly SpendWork[]>> = { chat: ['chat'], thread: ['thread'] }

/** What the shared app draws of it in a workspace. */
export function hostOwnUse({ orgId, slug, workspaceId }: { orgId: string; slug: string; workspaceId: string }): HostOwnUse {
  return {
    Sign: ({ work, ...props }) => <UseSign orgId={orgId} slug={slug} works={WORKS[work]} {...props} />,
    Part: function OwnPart(props) {
      return useSetFlag(BUDGETS_FLAG, orgId) ? <Part orgId={orgId} workspaceId={workspaceId} {...props} /> : null
    },
    // a guest has no budget of their own here, and nobody of the organisation to ask
    Ask: function OwnAsk(props) {
      const { session } = useSession()
      const isOn = useSetFlag(BUDGETS_FLAG, orgId)
      return isOn && session?.memberships.some(m => m.orgId === orgId) ? <AskInChat orgId={orgId} {...props} /> : null
    },
  }
}
