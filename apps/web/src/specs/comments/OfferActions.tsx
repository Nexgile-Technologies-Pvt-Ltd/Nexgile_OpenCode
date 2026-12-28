/**
 * RVW-4: the change that a finding offers, on its card and in the open thread. The main button takes it with one press: it becomes a
 * suggestion, or is in the text at once for whoever chose that in the menu beside it. When the words were changed since, the button says
 * **Write it again**; while the change waits, the card says who suggested it and whoever may accepts it here.
 */
import type { MouseEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, LoaderCircle } from 'lucide-react'
import type { SpecCommentThread } from '@nexgile/platform-client'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { focusMenuButton, menuRow } from '../components/SpecMenu'
import { ShellLink } from '../components/parts'
import { shownText } from '../editor/shown-text'
import { FINDING_BUTTON } from './NotAProblem'
import { changeOn, insteadChange, mainChange, type OfferedChange, type OfferPick } from './offers'
import type { Offers, ShownAt } from './useOffers'

type Translate = (key: string, values?: Record<string, unknown>) => string

const oneLine = (text: string, t: Translate) => shownText(text, t).replace(/\s+/g, ' ').trim()

const WHAT = { replace: 'specs.comments.offers.what.replace', insert: 'specs.comments.offers.what.insert', delete: 'specs.comments.offers.what.delete' } as const

/** "“fast enough” becomes “within 2 seconds”." */
export function changeWords({ offer, before }: OfferedChange, t: Translate): string {
  return t(WHAT[offer.change], { before: oneLine(before, t), after: oneLine(offer.text, t) })
}

/** The words of the button: what the finding says, with the name of the other document where that is what changes. */
export const buttonWords = ({ offer, place }: OfferedChange, t: Translate): string => (place ? t('specs.comments.offers.inOther', { name: place.name, label: offer.label }) : offer.label)

interface OfferActionsProps {
  finding: SpecCommentThread
  /** "Missing, 2 of 3", for who hears the buttons of several one after the other. */
  name: string
  offers: Offers
  /** The passage of the finding was deleted. */
  isGone: boolean
  /** The id of the sentence that says what an approved document needs. */
  hintId?: string | undefined
}

/** Whether the card has a button for the change. */
export const hasOfferActions = ({ finding, offers, isGone }: Pick<OfferActionsProps, 'finding' | 'offers' | 'isGone'>): boolean =>
  offers.maySuggest && !isGone && (finding.suggestion ? finding.suggestion.status === 'pending' : mainChange(finding) !== null)

export function OfferActions(props: OfferActionsProps) {
  const { finding, offers } = props
  if (!hasOfferActions(props)) return null
  return finding.suggestion ? <WaitingActions {...props} /> : <TakeButton key={mainChange(finding)!.side} {...props} change={mainChange(finding)!} />
}

const Working = () => {
  const { t } = useTranslation()
  return (
    <>
      <LoaderCircle aria-hidden="true" className="me-1.5 size-3.5 shrink-0 motion-safe:animate-spin" />
      <span role="status" className="sr-only">
        {t('specs.pieces.waiting')}
      </span>
    </>
  )
}

/** `change` is what the main button takes. One whose words were changed since is written again, or gives way to that of the other document. */
function TakeButton({ finding, name, offers, change, hintId }: OfferActionsProps & { change: OfferedChange }) {
  const { t } = useTranslation()
  const isBusy = offers.isBusy(finding)
  const label = (action: string) => t('specs.comments.kinds.of', { action, name })
  const isOld = offers.isOld(finding, change)
  const other = insteadChange(finding)
  const instead = other && change.side === 'here' && !offers.isOld(finding, other) ? other : null
  const take = (one: OfferedChange) => offers.onTake([{ thread: finding, change: one, name }])
  if (isOld && !offers.mayWriteAgain(finding))
    return (
      <>
        <p className="basis-full text-label-sm text-muted-foreground" data-offer-old="">
          {t('specs.comments.offers.old')}
        </p>
        {instead && <TakeButton finding={finding} name={name} offers={offers} isGone={false} change={instead} />}
      </>
    )
  const words = isOld ? t('specs.comments.offers.again.action') : buttonWords(change, t)
  const what = isOld ? t('specs.comments.offers.again.hint') : changeWords(change, t)
  const hasMenu = !isOld || instead !== null
  return (
    <span className="inline-flex max-w-full min-w-0" data-offer-take="">
      <PrimaryButton
        className={`${FINDING_BUTTON} h-auto min-h-7 min-w-0 py-1 text-start wrap-anywhere ${hasMenu ? 'rounded-e-none' : ''}`}
        disabled={isBusy}
        aria-busy={isBusy || undefined}
        aria-label={label(words)}
        aria-describedby={isOld ? undefined : hintId}
        title={what}
        onClick={() => (isOld ? offers.onWriteAgain(finding, change) : take(change))}
        {...(isOld ? { 'data-offer-again': '' } : { 'data-offer-main': change.side })}
      >
        {isBusy && <Working />}
        {words}
      </PrimaryButton>
      {hasMenu && (
        <OfferMenu name={name} isLocked={isBusy}>
          <Menu.Label className="px-3 py-2 text-label-sm text-muted-foreground wrap-anywhere" data-offer-what="">
            {what}
          </Menu.Label>
          {instead && (
            <Menu.Item
              className={`${menuRow} wrap-anywhere`}
              onSelect={(event) => {
                focusMenuButton(event)
                take(instead)
              }}
              data-offer-instead=""
            >
              {t('specs.comments.offers.instead', { name: instead.place!.name, label: instead.offer.label })}
            </Menu.Item>
          )}
          <AtOnceItem offers={offers} />
        </OfferMenu>
      )}
    </span>
  )
}

/** One press accepts the change too: the choice of each person, for all findings of all documents. */
function AtOnceItem({ offers }: { offers: Offers }) {
  const { t } = useTranslation()
  if (offers.right === 'no') return null
  return (
    <Menu.CheckboxItem className={`${menuRow} items-start`} checked={offers.atOnce} onCheckedChange={(isOn) => offers.onAtOnce(isOn === true)} onSelect={(event) => event.preventDefault()} data-offer-at-once="">
      <span aria-hidden="true" className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border border-foreground/60 bg-background text-accent">
        {offers.atOnce && <Check className="size-3.5" />}
      </span>
      <span className="flex min-w-0 flex-col">
        <span>{t('specs.comments.offers.atOnce')}</span>
        <span className="text-label-sm text-muted-foreground">{t('specs.comments.offers.atOnceHint')}</span>
        {offers.isNotSaved && (
          <span role="alert" className="text-label-sm text-destructive">
            {t('specs.comments.offers.atOnceNotSaved')}
          </span>
        )}
      </span>
    </Menu.CheckboxItem>
  )
}

function OfferMenu({ name, isLocked, children }: { name: string; isLocked: boolean; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        className={`${PRIMARY_BUTTON_CLASS} min-h-7 shrink-0 rounded-s-none border-s border-on-accent/30 px-1! py-0! pointer-coarse:min-h-11 pointer-coarse:w-11`}
        disabled={isLocked}
        aria-label={t('specs.comments.kinds.of', { action: t('specs.comments.offers.more'), name })}
        data-offer-menu=""
      >
        <ChevronDown aria-hidden="true" className="size-4" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={6} collisionPadding={12} className="z-dropdown max-h-(--radix-dropdown-menu-content-available-height) w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border border-border bg-background p-1 shadow-elev-2">
          {children}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** What is said of a suggestion that waits, and the way to it. */
export function WaitingLine({ finding, offers }: { finding: SpecCommentThread; offers: Offers }) {
  const { t } = useTranslation()
  const { suggestion } = finding
  if (suggestion?.status !== 'pending') return null
  const isOwn = suggestion.authorUserId === offers.userId
  const said = isOwn ? 'specs.comments.offers.waiting.byYou' : suggestion.authorName ? 'specs.comments.offers.waiting.by' : 'specs.comments.offers.waiting.bySomebody'
  return (
    <p className="text-label-sm text-foreground/80" data-offer-waits="">
      {t(said, { name: suggestion.authorName })} <ShowIt at={offers.shownAt(finding)} />
    </p>
  )
}

/** What settled a finding: "Settled by this change", with the way to it and the way back. */
export function SettledLine({ finding, offers }: { finding: SpecCommentThread; offers: Offers }) {
  const { t } = useTranslation()
  const { suggestion } = finding
  if (suggestion?.status !== 'accepted') return null
  const isBusy = offers.isBusy(finding)
  const at = offers.shownAt(finding)
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label-sm" data-offer-settled="">
      <span>
        {t(suggestion.id ? 'specs.comments.offers.settledBy' : 'specs.comments.offers.settledElsewhere')} <ShowIt at={at} />
      </span>
      {suggestion.id && suggestion.canUndo && offers.maySuggest && offers.right !== 'no' && (
        <SecondaryButton className={FINDING_BUTTON} disabled={isBusy} onClick={() => offers.onTakeBack(suggestion.id!)} data-offer-take-back="">
          {isBusy && <Working />}
          {t('specs.comments.offers.takeBack')}
        </SecondaryButton>
      )}
    </div>
  )
}

function ShowIt({ at }: { at: ShownAt }) {
  const { t } = useTranslation()
  if (!at) return null
  const { onShow } = at
  return (
    <ShellLink
      href={at.href}
      className="rounded-sm text-accent underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent"
      {...(onShow
        ? {
            onClick: (event: MouseEvent) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
              event.preventDefault()
              onShow()
            },
          }
        : {})}
      data-offer-show=""
    >
      {t('specs.comments.offers.showIt')}
    </ShellLink>
  )
}

function WaitingActions({ finding, name, offers }: OfferActionsProps) {
  const { t } = useTranslation()
  const suggestion = finding.suggestion!
  const isBusy = offers.isBusy(finding)
  // a change that somebody wrote otherwise is looked at where it is; so is one of an approved document, which accepting opens again
  const change = suggestion.side && changeOn(finding, suggestion.side)
  const mayAccept = change !== null && offers.right === 'yes' && !(offers.isApproved && change.side === 'here')
  const label = (key: string) => t('specs.comments.kinds.of', { action: t(key), name })
  return (
    <>
      {mayAccept && (
        <PrimaryButton className={FINDING_BUTTON} disabled={isBusy} aria-busy={isBusy || undefined} aria-label={label('specs.comments.offers.accept')} title={changeWords(change, t)} onClick={() => offers.onTake([{ thread: finding, change, name }], true)} data-offer-accept="">
          {isBusy && <Working />}
          {t('specs.comments.offers.accept')}
        </PrimaryButton>
      )}
      {suggestion.id && suggestion.authorUserId === offers.userId && (
        <SecondaryButton className={FINDING_BUTTON} disabled={isBusy} aria-label={label('specs.comments.offers.takeBack')} onClick={() => offers.onTakeBack(suggestion.id!)} data-offer-take-back="">
          {t('specs.comments.offers.takeBack')}
        </SecondaryButton>
      )}
    </>
  )
}
