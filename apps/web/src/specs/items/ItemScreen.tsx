/**
 * A work item (WRK-2), as data: what has to be done comes first, and the fields stand at the right. What reads
 * and saves it is `WorkItemContent`; the unit tests render this with `react-dom/server`.
 *
 * - The main part: title, purpose, **Done when**, "Not part of this", the run, the sub-tasks, **Talk**, and under it the folded sections,
 *   each with its number and only while something is in it. What is kept on purpose in the code stands open, and so does an assumption that
 *   turned out wrong: the builder must see it.
 * - At the right: the fields that have a value (`ItemFields`), what the item rests on (`ItemRestsOn`), its code (`ItemCode`). Where the item has
 *   less than 640 pixels, the fields are one line of chips under the title, and the rest follows the run (`item-screen.css`).
 * - In the page itself the order is the one in which it is read aloud: title, purpose, criteria, run, fields, talk.
 * - Each line of Done when has its tests and the circle that a person ticks (`ItemLines`, WRK-3).
 * - A text stays a text until its small pen is pressed. A change shows at once and is stored behind it; one that was refused is named
 *   above the item, with what can be done about it, and the field shows what is stored.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Ban, Bot, FileText, GitPullRequest, Globe, Library, ListChecks, Paperclip, Pencil, Sparkles, Ticket, Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { WorkItemComment, WorkItemDetail, WorkItemLine } from '@nexgile/platform-client'
import { writtenFor } from '@nexgile/shared/specs/comment-author'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { useFieldSizingFallback } from '@/hooks/useFieldSizingFallback'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatNumber } from '../../format'
import { initialsOf } from '../../initials'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { CommentMarkdown } from '../comments/markdown'
import { ShellLink } from '../components/parts'
import { ReadOn } from '../components/ReadOn'
import { sendWithKeys } from '../components/send-with-keys'
import { SPECS_AREA } from '../components/specs-styles'
import { TextSave } from '../components/TextSave'
import { offerLinking } from '../connections/pressed-place'
import { pasteMarkdown } from '../markdown-paste'
import { MODEL_WORD_NAMES } from '../model-words/model-words'
import type { ModelWordsHere } from '../model-words/use-model-words'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import { FromPastMark, PAST_CHIP } from '../views/FromPastMark'
import { phasesFor } from '../views/model/from-past'
import { emptied } from '../hooks/emptied'
import { AssumptionList } from './ItemAssumptions'
import { ItemCode } from './ItemCode'
import type { ItemContextState } from './ItemContext'
import { ITEM_FIELD_NAMES, ItemFields, openOnEnter, SetThere } from './ItemFields'
import { fieldsToAdd, hasCriteria, isEmptyItem, STATE_TONES, statesByNext, withChange } from './item-fields'
import { ItemFold, ItemHeadingContext, SectionHeading, type ItemHeadingLevel } from './ItemFold'
import { useKept } from './item-memory'
import { BlockedForm, BlockedReason, HistoryList, ItemRef, ProblemNotice, TextForm, useStateChoice, useTextEdit, type EditedText } from './item-pieces'
import { ChangedSince } from './ChangedSince'
import { DraftTheRest, ItemLines, type LinesTests } from './ItemLines'
import { OddityList } from './ItemOddities'
import { ItemRestsOn } from './ItemRestsOn'
import { FIELD_KEYS, ITEM_TYPE_KEYS, itemRights, parseAcceptance, PRIORITY_KEYS, setInJira, setInJiraWords, shownEvents, sourceWords, taskOwned, type ItemChange } from './model'
import { statusLabel } from './statuses'
import { SetInJira, TicketNotice } from './ticket'
import type { ItemViewProps } from './item-props'
import './item-screen.css'

export interface ItemScreenProps extends ItemViewProps {
  /** The level of the title: 1 on the item's page, 3 in a sheet, which has a title of its own. */
  heading: ItemHeadingLevel
  /** What is on its way to the server: it shows at once. */
  sending: ItemChange | null
  /** What was refused and is not given up. */
  unstored: ItemChange | null
  tasksHref: string | null
  spec: { title: string; href: string } | null
  contextLinks: ItemContextState
  /** CWK-7: what stands behind Recommended, Strong and Quick; null: no choice of a model here. */
  modelWords: ModelWordsHere | null
  /** The runs of the item. */
  run: ReactNode
  /** The button that starts one. An item that says nothing yet has none. */
  toStart: ReactNode
  /** Opens the agent with the question for criteria; null: there is no agent for this person. */
  onPropose: (() => void) | null
  /** The tests at each line of Done when (WRK-3). */
  lineTests: LinesTests
  onTick(line: WorkItemLine, isTicked: boolean): Promise<void>
  /** Somebody read what the requirements say since the work began, and says that the item still fits. */
  onFits(key: string): Promise<void>
  /** Opens the file picker of the attachments. */
  onAttach(): void
  /** Makes a ticket of the item in its tracker; null: there is nowhere to make one. */
  ticketForm: ReactNode | null
  /** Attachments, chats, requests and mentions: each of them knows whether there is something in it. */
  folds: ReactNode
}

/** The state in the line above the item: a chip, and a list of the states for somebody who may change it, those that come next first. */
export function ItemState({ item, statuses, canChange, onChange }: { item: WorkItemDetail; statuses: ItemViewProps['statuses']; canChange: boolean; onChange(change: ItemChange): void }) {
  const { t } = useTranslation()
  const state = useStateChoice(item, statuses, onChange)
  const words = statusLabel(t, item)
  const tone = STATE_TONES[item.status]
  if (!canChange || item.status === 'canceled' || (state.isInJira && state.options.length < 2)) {
    return <span className="item-state" data-tone={tone} data-item-status={item.status} title={words}><span className="truncate">{words}</span></span>
  }
  const { now, next, others } = statesByNext(state.options, state.value)
  const choose = (value: string) => {
    state.choose(value)
    if (state.options.find((option) => option.value === value)?.category === 'blocked' && item.status !== 'blocked') focusSoon(() => document.querySelector<HTMLElement>('[data-item-blocked-form] textarea'))
  }
  return (
    <select
      className="item-state"
      data-tone={tone}
      aria-label={t('specs.workItems.field.status')}
      title={words}
      value={state.value}
      onChange={(event) => choose(event.target.value)}
      onKeyDown={openOnEnter}
      data-item-field="status"
    >
      {now && <option value={now.value}>{now.label}</option>}
      {next.length > 0 && <optgroup label={t('specs.workItems.state.next')}>{next.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</optgroup>}
      {others.length > 0 && <optgroup label={t('specs.workItems.state.others')}>{others.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</optgroup>}
    </select>
  )
}

/** The words of what was refused: each field with the value that the person chose. A long text stands in its own form, which is still open. */
export function refusedWords(change: ItemChange, item: WorkItemDetail, known: Parameters<typeof withChange>[2] & { phases: ItemScreenProps['phases'] }, t: (key: string) => string): Array<{ name: string; value: string | null }> {
  const wanted = withChange(item, change, known)
  const none = t('specs.workItems.page.none')
  const values: Record<string, () => string | null> = {
    title: () => wanted.title,
    status: () => statusLabel(t, wanted),
    priority: () => t(PRIORITY_KEYS[wanted.priority]),
    type: () => t(ITEM_TYPE_KEYS[wanted.type]),
    assigneeId: () => (wanted.assigneeId ? wanted.assigneeName : t('specs.workItems.unassigned')),
    phaseId: () => known.phases?.find((phase) => phase.id === wanted.phaseId)?.name ?? t('specs.views.groups.noPhase'),
    startDate: () => wanted.startDate ?? none,
    dueDate: () => wanted.dueDate ?? none,
    labels: () => wanted.labels.map((label) => label.name).join(', ') || none,
    parent: () => wanted.parentKey ?? none,
    requirementIds: () => wanted.requirementIds.join(', ') || none,
    model: () => t(MODEL_WORD_NAMES[wanted.model ?? 'recommended']),
  }
  const names: Record<string, string> = { ...ITEM_FIELD_NAMES, assigneeId: ITEM_FIELD_NAMES.assignee, phaseId: ITEM_FIELD_NAMES.phase, acceptance: 'specs.workItems.fields.doneWhen', outOfScope: 'specs.workItems.fields.notPart' }
  const { description, statusId, blockedReason: _reason, takeOver: _over, ...fields } = change
  const set = [...new Set([...(statusId ? ['status'] : []), ...Object.keys(fields)])].filter((field) => field in values)
  return [...set.map((field) => ({ name: t(names[field] ?? FIELD_KEYS[field]!), value: values[field]!() })), ...Object.keys(description ?? {}).map((field) => ({ name: t(names[field] ?? FIELD_KEYS[field]!), value: null }))]
}

const Pen = ({ name, onPress, field }: { name: string; onPress(): void; field: string }) => {
  const { t } = useTranslation()
  const words = t('specs.workItems.page.editSection', { section: name })
  return <button type="button" className="item-small" onClick={onPress} aria-label={words} title={words} data-item-edit={field} data-print-hide=""><Pencil aria-hidden="true" /></button>
}

const inputOf = (id: string) => document.getElementById(`${id}-input`) as HTMLTextAreaElement | null

/** A text with its form: into it with the pen, and back to the pen when it is stored or left. */
function useEdited(text: EditedText) {
  const now = useTextEdit(text)
  const { open, setEdit } = now
  const back = () => focusSoon(() => (isFocusLost() ? document.querySelector<HTMLElement>(`[data-item-edit="${text.id}"], [data-item-say="${text.id}"], [data-item-add-field]`) : null))
  // The box takes the focus as it is drawn, not a moment later: in Safari what had the focus before **Add a field** has it back by then
  const isOpen = now.edit !== null
  const isAsked = useRef(false)
  useLayoutEffect(() => {
    if (!isOpen || !isAsked.current) return
    isAsked.current = false
    const input = inputOf(text.id)
    input?.setSelectionRange(input.value.length, input.value.length)
    input?.focus()
  }, [isOpen, text.id])
  return {
    text: { ...text, onSave: (next: string, version: number, saved: () => void) => text.onSave(next, version, () => { saved(); back() }) },
    now: { ...now, setEdit: (next: Parameters<typeof setEdit>[0]) => { setEdit(next); if (next === null) back() } },
    isOpen,
    open: () => {
      isAsked.current = true
      open()
    },
  }
}

function ItemTitle({ item, heading: Heading, canChange, tasksHref, onChange }: { item: WorkItemDetail; heading: 'h1' | 'h3'; canChange: boolean; tasksHref: string | null; onChange: ItemScreenProps['onChange'] }) {
  const { t } = useTranslation()
  const id = useId()
  // On its page the title is the heading that a new page begins with; a sheet has a title of its own, which has the focus
  const start = usePageHeadingFocus()
  const isPage = Heading === 'h1'
  const [isOpen, setOpen] = useState(false)
  const isOwned = taskOwned(item)
  const may = canChange && !isOwned && !setInJira(item, 'title')
  const words = <span {...nameProps(item.title, 300)} />
  const setBy = t('specs.workItems.page.setByTask', { task: item.taskRef?.taskId ?? '' })
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {may && isOpen ? (
        <Heading className="item-title">
          <label htmlFor={id} className="sr-only">{t('specs.workItems.field.title')}</label>
          <TextSave id={id} className="item-value-box" value={item.title} required version={item.version} autoFocus onSave={(title, version) => onChange({ title }, version)} onLeave={(how) => {
            setOpen(false)
            if (how === 'key') focusSoon(() => document.querySelector<HTMLElement>('[data-item-field-open="title"]'))
          }} data-item-field="title" />
        </Heading>
      ) : (
        <Heading ref={isPage ? start : undefined} tabIndex={isPage ? -1 : undefined} className="item-title" data-item-title="">
          {may ? <button type="button" onClick={() => setOpen(true)} aria-describedby={`${id}-hint`} data-item-field-open="title">{words}</button> : words}
        </Heading>
      )}
      {may && <span id={`${id}-hint`} hidden>{t('specs.workItems.fields.titleHint')}</span>}
      {item.fromPast && <FromPastMark className={`w-fit ${PAST_CHIP}`} />}
      {/* its words are there before its address is, so the text below it stays where it is */}
      {isOwned && (tasksHref ? <ShellLink href={tasksHref} className="w-fit text-label-sm text-secondary underline underline-offset-2" data-item-task-link="">{setBy}</ShellLink> : <span className="w-fit text-label-sm text-secondary">{setBy}</span>)}
      <SetInJira item={item} field="title" />
    </div>
  )
}

export function ItemScreen(props: ItemScreenProps) {
  const { orgSlug, project, events, comments, people, assignees = people, statuses, phases = [], me, now, saving = false, heading, sending, unstored } = props
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const uid = useId()
  const known = useMemo(() => ({ people, statuses: statuses ?? null, phases }), [people, statuses, phases])
  const item = useMemo(() => withChange(props.item, sending, known), [props.item, sending, known])
  const rights = itemRights(project.allowed)
  const isCanceled = item.status === 'canceled'
  const canChange = rights.edit && !isCanceled
  const state = useStateChoice(item, statuses, (change) => props.onChange(change))
  /** What is being added at the right, from **Add a field**. */
  const [adding, setAdding] = useState<'requirements' | 'web' | 'pullRequest' | 'ticket' | null>(null)
  const stopAdding = (how: 'key' | 'away' = 'key') => {
    setAdding(null)
    if (how === 'key') focusSoon(() => (isFocusLost() ? document.querySelector<HTMLElement>('[data-item-add-field]') : null))
  }
  // LNK-2: **Link something** in the sheet of connections, which is closed by then
  const openLinking = useRef(props.contextLinks.onOpenAdd)
  openLinking.current = props.contextLinks.onOpenAdd
  const mayLink = heading === 1 && canChange && props.contextLinks.canWrite
  useEffect(() => {
    if (!mayLink) return
    return offerLinking({
      documentId: null,
      link: () => {
        openLinking.current()
        focusSoon(() => document.querySelector<HTMLElement>('[data-context-adding] :is(select, input, button)'))
      },
    })
  }, [mayLink])
  const names = useMemo(() => new Map(people.map((p) => [p.userId, p.displayName])), [people])
  const person = useCallback((userId: string) => (names.has(userId) ? (names.get(userId) ?? t('specs.members.unnamed')) : null), [names, t])

  const { purpose: purposeText, outOfScope: outOfScopeText } = item.description
  // The form of a text compares with what is stored: what it sends itself is no change of somebody else
  const stored = props.item.description
  const base = { version: item.version, saving }
  const purpose = useEdited({ ...base, id: 'purpose', title: t('specs.workItems.field.purpose'), value: stored.purpose, onSave: (text, version, saved) => props.onChange({ description: { purpose: text } }, version, saved) })
  const doneWhen = useEdited({ ...base, id: 'acceptance', title: t('specs.workItems.fields.doneWhen'), value: stored.acceptance.map((line) => `- ${line}`).join('\n'), lines: true, onSave: (text, version, saved) => props.onChange({ description: { acceptance: parseAcceptance(text).map((line) => line.replace(/^[-*]\s+/, '')) } }, version, saved) })
  const notPart = useEdited({ ...base, id: 'outOfScope', title: t('specs.workItems.fields.notPart'), value: stored.outOfScope, onSave: (text, version, saved) => props.onChange({ description: { outOfScope: text } }, version, saved) })
  const mayPurpose = canChange && !setInJira(item, 'purpose')
  const isEmpty = isEmptyItem(item)
  // what is built already asks nobody when it would be done; whoever wants to say it finds it under "Add a field"
  const isBuilt = item.status === 'in_review' || item.status === 'done'
  const isTicketWrong = !!item.ticket && (item.ticket.problems.length > 0 || !item.ticket.there)
  const ticket = <TicketNotice item={item} on={props.ticketsSent ?? true} saving={saving} {...(canChange && props.onRetryTicket ? { onRetry: props.onRetryTicket } : {})} />
  const history = shownEvents(events).length
  // The words of then go with the answer, and the button with them: the focus goes on to the lines that they were about
  const fits = async (key: string) => {
    await props.onFits(key)
    focusSoon(() => (isFocusLost() ? document.querySelector<HTMLElement>('[data-item-section="acceptance"] :is(button, a[href])') : null))
  }

  return (
    <ItemHeadingContext.Provider value={heading}>
      <article className="item-screen" data-work-item={item.key} data-item-version={item.version} aria-busy={saving}>
        <ProblemNotice problem={props.problem ?? null} onRetry={props.onRetry} onReloadAndApply={props.onReloadAndApply} onDiscard={props.onDiscard} onCancel={props.onCancel}>
          {unstored && (
            <ul className="flex flex-col text-label-sm" aria-label={t('specs.workItems.fields.notStored')} data-item-unstored="">
              {refusedWords(unstored, props.item, known, t).map(({ name, value }) => <li key={name} className="wrap-anywhere"><span className="text-secondary">{name}{value !== null && ': '}</span>{value}</li>)}
            </ul>
          )}
        </ProblemNotice>
        <div className="item-grid">
          <div className="item-top">
            {item.detachedAt && !isCanceled && (
              <Notice tone="info">
                <span className="flex flex-wrap items-center gap-2"><span data-item-detached="">{t('specs.workItems.page.detached')}</span>{rights.edit && <SecondaryButton className="h-8 !px-3 text-label-sm" onClick={props.onRestore} disabled={saving} data-item-put-back="">{t('specs.workItems.page.putBack')}</SecondaryButton>}</span>
              </Notice>
            )}
            {isCanceled && (
              <Notice tone="info">
                <span className="flex flex-wrap items-center gap-2">
                  <span data-item-canceled="">{state.isInJira ? t('specs.workItems.page.canceledByTicket', setInJiraWords(item).values) : item.taskRef ? t('specs.workItems.page.canceledNotice') : t('specs.workItems.page.canceledPlainNotice')}</span>
                  {rights.edit && !state.isInJira && <PrimaryButton className="h-8 !px-3 text-label-sm" onClick={props.onRestore} disabled={saving} data-item-restore="">{t('specs.workItems.page.restore')}</PrimaryButton>}
                </span>
              </Notice>
            )}
            {isTicketWrong && ticket}
            <ItemTitle item={item} heading={heading === 1 ? 'h1' : 'h3'} canChange={canChange} tasksHref={props.tasksHref} onChange={props.onChange} />
            <BlockedForm state={state} saving={saving} />
            <BlockedReason item={item} />
          </div>

          <div className="item-text">
            {(purposeText.trim() !== '' || purpose.isOpen || mayPurpose || isEmpty) && (
              <section aria-labelledby={`${uid}-purpose`} data-item-section="purpose">
                <span id={`${uid}-purpose`} className="sr-only">{t('specs.workItems.field.purpose')}</span>
                {purpose.isOpen && mayPurpose ? (
                  <TextForm {...purpose} />
                ) : purposeText.trim() === '' ? (
                  mayPurpose
                    ? <button type="button" className="item-say" onClick={purpose.open} data-item-say="purpose">{t('specs.workItems.fields.sayWhat')}</button>
                    : <p className="text-label-sm text-secondary">{t('specs.workItems.fields.nothingSaid')}</p>
                ) : (
                  <div className="flex min-w-0 items-start gap-2">
                    <div className="min-w-0 flex-1"><ReadOn><CommentMarkdown body={purposeText} mentionLabel={(name) => name} /></ReadOn></div>
                    {mayPurpose && <Pen name={purpose.text.title} field="purpose" onPress={purpose.open} />}
                    <SetThere item={item} field="purpose" />
                  </div>
                )}
              </section>
            )}

            {(!isEmpty || doneWhen.isOpen) && (hasCriteria(item) || item.reworded || doneWhen.isOpen || (canChange && !isBuilt)) && (
              <section aria-labelledby={`${uid}-done`} className="flex min-w-0 flex-col gap-1.5" data-item-section="acceptance">
                <div className="flex min-h-7 items-center gap-2">
                  <SectionHeading id={`${uid}-done`}>{doneWhen.text.title}</SectionHeading>
                  {canChange && !doneWhen.isOpen && <Pen name={doneWhen.text.title} field="acceptance" onPress={doneWhen.open} />}
                </div>
                {doneWhen.isOpen && canChange && <TextForm {...doneWhen} />}
                <ChangedSince item={item} onFits={canChange ? fits : null} now={now} locale={locale} />
                <ItemLines item={item} orgSlug={orgSlug} projectKey={project.key} withOwn={!doneWhen.isOpen} tests={props.lineTests} onTick={canChange ? props.onTick : null} now={now} locale={locale} />
                {/* Under the lines that it is about: above them it would be one control more before the first line (screen-measures). An item that writes tests is about nothing else */}
                {canChange && !doneWhen.isOpen && item.type !== 'test' && <DraftTheRest tests={props.lineTests} />}
              </section>
            )}
            {!hasCriteria(item) && canChange && !isBuilt && !doneWhen.isOpen && props.onPropose && (
              <SecondaryButton className="h-8 w-fit gap-1.5 !px-3 text-label-sm" onClick={props.onPropose} data-item-propose=""><Sparkles aria-hidden="true" className="size-4 text-accent" />{t('specs.workItems.fields.propose')}</SecondaryButton>
            )}

            {(outOfScopeText.trim() !== '' || (notPart.isOpen && canChange)) && (
              <section aria-label={notPart.text.title} data-item-section="outOfScope">
                {notPart.isOpen && canChange ? (
                  <div className="flex flex-col gap-1.5"><SectionHeading id={`${uid}-not`}>{notPart.text.title}</SectionHeading><TextForm {...notPart} /></div>
                ) : (
                  <div className="flex min-w-0 items-start gap-2 text-secondary">
                    <div className="min-w-0 flex-1"><ReadOn><CommentMarkdown body={`${notPart.text.title}:${/\n/.test(outOfScopeText.trim()) || /^([-*>#|]|\d+\.|```)/.test(outOfScopeText.trim()) ? '\n\n' : ' '}${outOfScopeText.trim()}`} mentionLabel={(name) => name} /></ReadOn></div>
                    {canChange && <Pen name={notPart.text.title} field="outOfScope" onPress={notPart.open} />}
                  </div>
                )}
              </section>
            )}

            {adding === 'ticket' && props.ticketForm && canChange && !item.ticket && (
              <div className="flex flex-col gap-2 rounded-lg border border-border p-3" onKeyDown={(event) => {
                if (event.key !== 'Escape' || event.defaultPrevented) return
                event.stopPropagation()
                stopAdding()
              }} data-item-adding-ticket="">
                {props.ticketForm}
                <SecondaryButton className="h-8 w-fit !px-3 text-label-sm" onClick={() => stopAdding()}>{t('specs.workItems.context.cancel')}</SecondaryButton>
              </div>
            )}

            {props.run}
            {!isEmpty && props.toStart}

            {item.children.length > 0 && (
              <section aria-labelledby={`${uid}-children`} className="flex min-w-0 flex-col gap-1.5" data-item-children="">
                <SectionHeading id={`${uid}-children`}>{t('specs.workItems.page.children')} <span className="font-normal text-secondary">{formatNumber(item.children.length, { locale })}</span></SectionHeading>
                <ul className="flex min-w-0 flex-col gap-1.5">{item.children.map((child) => <li key={child.id}><ItemRef orgSlug={orgSlug} projectKey={project.key} item={child} /></li>)}</ul>
              </section>
            )}
          </div>

          <aside className="item-side" aria-label={t('specs.workItems.fields.aside')}>
            <ItemFields
              orgSlug={orgSlug}
              projectKey={project.key}
              item={item}
              canChange={canChange}
              saving={saving}
              people={assignees}
              phases={phasesFor(phases, item)}
              modelWords={props.modelWords}
              me={me}
              onChange={props.onChange}
              onAddDependency={props.onAddDependency}
              onRemoveDependency={props.onRemoveDependency}
              findItems={props.findItems}
              more={[
                [
                  !hasCriteria(item) && !doneWhen.isOpen && { id: 'acceptance', label: doneWhen.text.title, icon: ListChecks, onSelect: doneWhen.open },
                  outOfScopeText.trim() === '' && !notPart.isOpen && { id: 'outOfScope', label: notPart.text.title, icon: Ban, onSelect: notPart.open },
                ],
                [
                  fieldsToAdd(item).includes('requirementIds') && { id: 'requirementIds', label: t('specs.workItems.field.requirementIds'), icon: FileText, onSelect: () => setAdding('requirements') },
                  { id: 'context', label: t('specs.workItems.fields.context'), icon: Library, onSelect: props.contextLinks.onOpenAdd },
                  { id: 'web', label: t('specs.workItems.page.externalLink'), icon: Globe, onSelect: () => setAdding('web') },
                  { id: 'pullRequest', label: t('specs.workItems.fields.pullRequest'), icon: GitPullRequest, onSelect: () => setAdding('pullRequest') },
                  { id: 'attachment', label: t('specs.workItems.fields.attachment'), icon: Paperclip, onSelect: props.onAttach },
                  props.ticketForm !== null && !item.ticket && { id: 'ticket', label: t('specs.workItems.fields.ticket'), icon: Ticket, onSelect: () => {
                    setAdding('ticket')
                    focusSoon(() => document.querySelector<HTMLElement>('[data-item-adding-ticket] :is(select, button)'))
                  } },
                ],
              ]}
            />
            {!isTicketWrong && item.ticket && <div className="item-ticket">{ticket}</div>}
            <ItemRestsOn
              orgSlug={orgSlug}
              projectKey={project.key}
              item={item}
              spec={props.spec}
              context={props.contextLinks}
              canChange={canChange}
              saving={saving}
              open={adding === 'requirements' || adding === 'web' ? adding : null}
              onOpen={setAdding}
              onDone={stopAdding}
              onChange={props.onChange}
              onAddWeb={props.onAddExternalLink}
              onUnlink={props.onUnlink}
            />
            <ItemCode item={item} canChange={canChange} saving={saving} now={now} isOpen={adding === 'pullRequest'} onDone={() => stopAdding()} onAdd={props.onAddLink} onUnlink={props.onUnlink} />
          </aside>

          <div className="item-more">
            <Talk comments={comments} person={person} now={now} locale={locale} canComment={rights.comment} saving={saving} onComment={props.onComment} />
            <div className="flex min-w-0 flex-col empty:hidden">
              {(item.oddities?.length ?? 0) > 0 && (
                <ItemFold name="oddities" isOpen title={t(item.oddities!.every((one) => one.verdict === 'keep') ? 'specs.workItems.fold.kept' : 'specs.oddities.item.heading')} count={item.oddities!.length}>
                  <div data-item-oddities={item.oddities!.length}><OddityList orgSlug={orgSlug} projectKey={project.key} oddities={item.oddities!} /></div>
                </ItemFold>
              )}
              {(item.assumptions?.length ?? 0) > 0 && (
                <ItemFold name="assumptions" isOpen={item.assumptions!.some((one) => one.state === 'wrong')} title={t('specs.workItems.fold.assumptions')} count={item.assumptions!.length}>
                  <div data-item-assumptions={item.assumptions!.length}><AssumptionList orgSlug={orgSlug} projectKey={project.key} assumptions={item.assumptions!} /></div>
                </ItemFold>
              )}
              {props.folds}
              {history > 0 && <ItemFold name="history" title={t('specs.workItems.page.history')} count={history}><div data-item-history=""><HistoryList events={events} person={person} now={now} locale={locale} /></div></ItemFold>}
            </div>
          </div>
        </div>
      </article>
    </ItemHeadingContext.Provider>
  )
}

/** What a program says while it works for a person is not that person's word: it has a face and a name of its own. */
const PROGRAM_FACES: Partial<Record<WorkItemComment['source'], typeof Bot>> = { agent: Bot, automation: Zap }

function Talk({ comments, person, now, locale, canComment, saving, onComment }: { comments: readonly WorkItemComment[]; person(userId: string): string | null; now: number; locale: string; canComment: boolean; saving: boolean; onComment(body: string, done: () => void): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [comment, setComment] = useKept('comment', '')
  const box = useRef<HTMLTextAreaElement>(null)
  useFieldSizingFallback(box, comment)
  const list = useRef<HTMLOListElement>(null)
  /** Only its own comment stops the button: another change that is on its way takes neither the button nor the next Tab from the person. */
  const [isSending, setSending] = useState(false)
  useEffect(() => {
    if (!saving) setSending(false)
  }, [saving])
  /** How many comments there were when this person sent one that is not in the list yet. */
  const sentAfter = useRef<number | null>(null)
  // The button goes with the text that was sent, and the focus with the button: it goes on to the new comment
  useEffect(() => {
    if (sentAfter.current === null || comments.length <= sentAfter.current) return
    sentAfter.current = null
    if (isFocusLost()) (list.current?.lastElementChild as HTMLElement | null)?.focus()
  }, [comments.length])
  if (comments.length === 0 && !canComment) return null
  return (
    <section aria-labelledby={`${id}-h`} className="flex min-w-0 flex-col gap-2.5" data-item-discussion="">
      <SectionHeading id={`${id}-h`}>{t('specs.workItems.fields.talk')}</SectionHeading>
      <ol ref={list} className="flex min-w-0 flex-col gap-3 empty:hidden">
        {comments.map((one) => {
          const name = one.authorName ?? (one.authorUserId ? person(one.authorUserId) : null) ?? t('specs.workItems.formerMember')
          const Program = PROGRAM_FACES[one.source]
          const source = one.source === 'person' || Program ? null : sourceWords(one)
          return (
            <li key={one.id} tabIndex={-1} className="flex min-w-0 items-start gap-2.5" data-item-comment={one.id} data-item-comment-source={one.source}>
              <span aria-hidden="true" className={`item-face${Program ? ' is-program' : ''}`}>{Program ? <Program className="size-3.5" /> : initialsOf(name)}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="flex flex-wrap items-baseline gap-x-1.5 text-label-sm text-secondary">
                  <span className="font-semibold text-foreground" {...nameProps(Program ? writtenFor(name, { source: one.source, sourceRef: { automationName: one.sourceRef } }, t) : name)} />
                  {source && <span className="rounded bg-accent/10 px-1">{t(source.key, source.values)}</span>}
                  <time dateTime={one.createdAt}>{relativeTime(one.createdAt, now, locale) ?? ''}</time>
                </p>
                <CommentMarkdown body={one.body} mentionLabel={(who) => who} />
              </div>
            </li>
          )
        })}
      </ol>
      {canComment && (
        <form
          className="flex min-w-0 flex-col gap-2"
          onKeyDown={sendWithKeys}
          onSubmit={(event) => {
            event.preventDefault()
            if (isSending || !comment.trim()) return
            setSending(true)
            sentAfter.current = comments.length
            onComment(comment.trim(), () => setComment(emptied(comment)))
          }}
        >
          <label htmlFor={`${id}-comment`} className="sr-only">{t('specs.workItems.page.addComment')}</label>
          <textarea ref={box} id={`${id}-comment`} rows={1} className={`${SPECS_AREA} field-sizing-content max-h-80 resize-none`} value={comment} placeholder={t('specs.workItems.fields.comment')} onChange={(event) => setComment(event.target.value)} onPaste={pasteMarkdown} data-item-comment-input="" />
          <PersonalDataHint text={comment} onHide={setComment} />
          {comment.trim() !== '' && <div><PrimaryButton type="submit" className="h-8 !px-3 text-label-sm" aria-disabled={isSending || undefined}>{t('specs.workItems.page.postComment')}</PrimaryButton></div>}
        </form>
      )}
    </section>
  )
}
