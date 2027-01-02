/**
 * The fields of a work item (WRK-2): the column at its right, or one line of chips where there is little room.
 *
 * - Only a field with a value is shown (`item-fields.ts`); **Add a field** lists the others, and what else can be put on the item.
 * - A field looks like text and is a control: a press or Enter opens its list, or puts the cursor into it. For somebody who may not
 *   change it, it is text. A field that a ticket sets is text too, with the way to the ticket.
 * - A field that is emptied goes, and the focus goes to **Add a field**.
 */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { ChevronRight, ExternalLink, Pencil, Plus, X, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { MODEL_WORDS, type ModelWord, type WorkItemDependency, type WorkItemDetail, type WorkItemPhase } from '@nexgile/platform-client'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDay } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { apart, nameProps } from '../../shell/display'
import { askedField, useAskedField } from '../components/asked-field'
import { useIsPhone, useSheetPress } from '../components/PageBar'
import { TextSave } from '../components/TextSave'
import { MODEL_WORD_NAMES, mayChooseModel, modelWordTip } from '../model-words/model-words'
import { ModelWordButton } from '../model-words/ModelWordPicker'
import type { ModelWordsHere } from '../model-words/use-model-words'
import { emptied } from '../hooks/emptied'
import { fieldsToAdd, ITEM_FIELDS, shownFields, type ItemField } from './item-fields'
import { useKept } from './item-memory'
import { ItemKeyChoices, type ItemKeyChoice } from './ItemKeyChoices'
import { ItemLink } from './ItemLink'
import { assigneeWords, ITEM_TYPE_KEYS, parseLabels, PRIORITY_KEYS, setInJira, setInJiraWords, taskOwned, type ItemChange, type Ticketed } from './model'
import { statusLabel } from './statuses'
import { TicketLink } from './ticket'
import type { Person } from './item-props'

/**
 * The mouse went from an entry straight into the list beside it: quickly, over a remote desktop, or on a computer that is busy. The menu
 * would take the focus back then, which closes the list and itself before the press.
 */
const intoItsList = (event: PointerEvent<HTMLElement>) => {
  if (event.relatedTarget instanceof Element && event.relatedTarget.closest('[data-item-add-list]')) event.preventDefault()
}

/** In a narrow window its list comes over the other entries: only a press opens it, not the mouse on its way to one of them. */
const opensWithAPress = (event: PointerEvent<HTMLElement>) => {
  event.preventDefault()
  event.currentTarget.focus({ preventScroll: true })
}

export interface ItemFieldsProps {
  orgSlug: string
  projectKey: string
  item: WorkItemDetail
  /** The person may change it, and it is not canceled. */
  canChange: boolean
  saving: boolean
  people: readonly Person[]
  phases: readonly Pick<WorkItemPhase, 'id' | 'name'>[]
  /** CWK-7: what stands behind Recommended, Strong and Quick; null: no choice here. */
  modelWords: ModelWordsHere | null
  me: string
  onChange(change: ItemChange, version?: number): void
  onAddDependency(key: string, done: () => void): void
  onRemoveDependency(key: string): void
  /** The items that "Waits for" and "Part of" offer while they are written. */
  findItems(words: string): Promise<readonly ItemKeyChoice[]>
  /** What else can be put on the item; a group each. */
  more: ReadonlyArray<ReadonlyArray<AddEntry | false>>
}

/** Something that **Add a field** offers beside the fields. */
export interface AddEntry {
  id: string
  label: string
  icon: LucideIcon
  /** It puts the focus where the person goes on. */
  onSelect(): void
}

export const ITEM_FIELD_NAMES: Readonly<Record<ItemField, string>> = {
  assignee: 'specs.workItems.fields.person',
  priority: 'specs.workItems.field.priority',
  phase: 'specs.workItems.field.phase',
  model: 'specs.modelWord.label',
  waitsFor: 'specs.workItems.page.waitsFor',
  blocks: 'specs.workItems.page.blocks',
  startDate: 'specs.workItems.fields.start',
  dueDate: 'specs.workItems.fields.due',
  labels: 'specs.workItems.field.labels',
  type: 'specs.workItems.field.type',
  parent: 'specs.workItems.fields.partOf',
  requirementIds: 'specs.workItems.field.requirementIds',
}

/** The fields that are chosen from a list. */
type ChoiceField = 'assignee' | 'priority' | 'phase' | 'type'
const isChoice = (field: ItemField): field is ChoiceField => field === 'assignee' || field === 'priority' || field === 'phase' || field === 'type'

/** So many items it waits for are named at once. */
const NAMED = 5

/** A list opens with Enter too, like every other field here; while it is open its keys are its own. */
export const openOnEnter = (event: KeyboardEvent<HTMLSelectElement>) => {
  // The list closes with Escape, and the sheet around the item stays
  if (event.key === 'Escape' && isPickerOpen(event.currentTarget)) return event.stopPropagation()
  // Safari has no `showPicker` for a list, and opens it with Enter by itself
  if (event.key !== 'Enter' || isPickerOpen(event.currentTarget) || !('showPicker' in event.currentTarget)) return
  event.preventDefault()
  event.currentTarget.showPicker()
}
const isPickerOpen = (select: HTMLSelectElement): boolean => {
  try {
    return select.matches(':open')
  } catch {
    // A browser that draws its own list, which takes the keys for itself
    return false
  }
}

export interface PickOption {
  value: string
  label: string
}

/** A field that is chosen from a list, as text until it is pressed. `tip`: more than its words says a tooltip. */
export function PickField({ id, field, name, value, words, tip, options, canChange, onPick, note }: { id: string; field: string; name: string; value: string; words: string; tip?: string; options: readonly PickOption[]; canChange: boolean; onPick(value: string): void; note?: ReactNode }) {
  return (
    <Row field={field} name={name} forId={canChange ? id : null}>
      {canChange ? (
        <select id={id} className="item-value" value={value} title={tip || words} onChange={event => onPick(event.target.value)} onKeyDown={openOnEnter} data-item-field={field}>
          {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      ) : <span className="item-value-text" data-item-field-text={field} {...nameProps(words, 200)} {...(tip ? { title: tip } : {})} />}
      {note}
    </Row>
  )
}

export function Row({ field, name, forId = null, children }: { field: string; name: string; forId?: string | null; children: ReactNode }) {
  return (
    <div className="item-field" data-item-field-row={field}>
      {forId ? <label htmlFor={forId} className="item-field-name">{name}</label> : <span className="item-field-name">{name}</span>}
      <div className="item-field-value">{children}</div>
    </div>
  )
}

/**
 * A field that is written, as text until it is pressed. `shown` is how it reads; with `isLink` that holds a link, and a small button
 * beside it opens the field.
 */
export function WrittenField({ field, name, type = 'text', value, shown, isLink = false, canChange, isOpen, version, placeholder, list, onOpen, onDone, onSave, note }: {
  field: string
  name: string
  type?: 'text' | 'date'
  value: string
  shown: ReactNode
  isLink?: boolean
  canChange: boolean
  isOpen: boolean
  version: number
  placeholder?: string
  /** The id of what the browser offers while it is written. */
  list?: string
  onOpen(): void
  onDone(how: 'key' | 'away'): void
  onSave(next: string, version: number): void
  note?: ReactNode
}) {
  const { t } = useTranslation()
  const id = useId()
  if (isOpen && canChange) {
    return (
      <Row field={field} name={name} forId={id}>
        <TextSave id={id} type={type} className="item-value-box" value={value} version={version} onSave={onSave} onLeave={onDone} autoFocus {...(placeholder ? { placeholder } : {})} {...(list ? { list } : {})} data-item-field={field} />
      </Row>
    )
  }
  return (
    <Row field={field} name={name}>
      {!canChange ? (
        <span className="item-value-text" data-item-field-text={field}>{shown}</span>
      ) : isLink ? (
        <span className="item-value-text" data-item-field-text={field}>
          {shown}
          <button type="button" className="item-small" onClick={onOpen} aria-label={t('specs.workItems.fields.change', { field: name })} title={t('specs.workItems.fields.change', { field: name })} data-item-field-open={field}><Pencil aria-hidden="true" /></button>
        </span>
      ) : (
        <button type="button" className="item-value" onClick={onOpen} aria-label={`${name}: ${typeof shown === 'string' ? shown : value}`} data-item-field-open={field}><span>{shown}</span></button>
      )}
      {note}
    </Row>
  )
}

/** A small way to the ticket that sets a field: where it can be changed. */
export function SetThere({ item, field }: { item: Ticketed; field: string }) {
  const { t } = useTranslation()
  if (!item.ticket || !setInJira(item, field)) return null
  const words = setInJiraWords(item)
  const said = t(words.key, words.values)
  return (
    <span className="item-there" title={said} data-set-in-jira={field}>
      <TicketLink ticket={item.ticket} icon={false}><ExternalLink aria-hidden="true" className="size-3.5" /><span className="sr-only">{said}</span></TicketLink>
    </span>
  )
}

function Dependencies({ items, orgSlug, projectKey, canRemove, saving, onRemove, name }: { items: ReadonlyArray<Omit<WorkItemDependency, 'origin'> & { origin?: string }>; orgSlug: string; projectKey: string; canRemove: boolean; saving: boolean; onRemove?: (key: string) => void; name: string }) {
  const { t } = useTranslation()
  const [isAll, setAll] = useState(false)
  const shown = isAll || items.length <= NAMED + 1 ? items : items.slice(0, NAMED)
  return (
    <ul aria-label={name} className="flex min-w-0 flex-col">
      {shown.map(one => (
        <li key={one.id} className="item-dependency">
          {/* one that the plan sets has no cross: it says where to change it */}
          <span className="min-w-0 wrap-anywhere" title={one.origin === 'tasks' ? `${one.title}, ${t('specs.workItems.page.fromTasks')}` : one.title}>
            <ItemLink orgSlug={orgSlug} projectKey={projectKey} itemKey={one.key} className="underline-offset-2 hover:underline" data-item-ref={one.key}>{one.key}</ItemLink>
            <span className="sr-only"> {one.title}</span>
            <span className="text-secondary" data-item-status={one.status}>, {statusLabel(t, { status: one.status, statusName: one.statusName ?? null })}</span>
            {one.origin === 'tasks' && <span className="sr-only">, {t('specs.workItems.page.fromTasks')}</span>}
          </span>
          {canRemove && one.origin !== 'tasks' && onRemove && (
            <button type="button" className="item-small" disabled={saving} onClick={() => onRemove(one.key)} aria-label={t('specs.workItems.page.removeDependency', { key: one.key })} title={t('specs.workItems.page.removeDependency', { key: one.key })}><X aria-hidden="true" /></button>
          )}
        </li>
      ))}
      {shown.length < items.length && <li><button type="button" className="item-value" onClick={() => setAll(true)}><span>{t('specs.workItems.fields.more', { count: items.length - shown.length })}</span></button></li>}
    </ul>
  )
}

export function ItemFields(props: ItemFieldsProps) {
  const { orgSlug, projectKey, item, canChange, saving, people, phases, modelWords, me, onChange } = props
  const { t, i18n } = useTranslation()
  const uid = useId()
  const keys = `${uid}-keys`
  const locale = i18n.language || 'en'
  /** The field that is being written: one of those that are shown, or a new one. */
  const [open, setOpen] = useState<ItemField | null>(() => (canChange && askedField() === 'assignee' ? 'assignee' : null))
  const add = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  /** What was chosen from the menu, until the menu is gone. */
  const next = useRef<(() => void) | null>(null)
  const isPhone = useIsPhone()
  const press = useSheetPress()
  const isOwned = taskOwned(item)
  const shown = shownFields(item, { mayChooseModel: mayChooseModel(modelWords) })
  const missing = canChange ? fieldsToAdd(item) : []
  const may = (field: ItemField) => canChange && !setInJira(item, field) && !(isOwned && (field === 'parent' || field === 'requirementIds'))
  const name = (field: ItemField) => t(ITEM_FIELD_NAMES[field])

  // "Assign" on the home leads here: the person is chosen with the next press
  useAskedField('assignee', canChange, () => list.current?.querySelector<HTMLElement>('[data-item-field="assignee"]'))

  /** Where the field stood, there is nothing any more once it is empty. */
  const rescue = useCallback(() => focusSoon(() => (isFocusLost() ? add.current : null)), [])
  const done = (field: ItemField) => (how: 'key' | 'away') => {
    setOpen(null)
    if (how === 'key') focusSoon(() => list.current?.querySelector<HTMLElement>(`[data-item-field-open="${field}"]`) ?? (isFocusLost() ? add.current : null))
  }

  const mine = people.find(person => person.userId === me)
  const nameOf = (person: Person) => person.displayName ?? t('specs.members.unnamed')
  const choices: Record<ChoiceField, { options: PickOption[]; none: string; pick(value: string): ItemChange }> = {
    assignee: {
      none: '',
      options: [
        ...(mine ? [{ value: mine.userId, label: t('specs.workItems.fields.me', { name: apart(nameOf(mine)) }) }] : []),
        ...people.filter(person => person !== mine).map(person => ({ value: person.userId, label: nameOf(person) })),
      ],
      pick: value => ({ assigneeId: value || null }),
    },
    priority: {
      none: 'none',
      options: (Object.keys(PRIORITY_KEYS) as Array<WorkItemDetail['priority']>).filter(priority => priority !== 'none').map(priority => ({ value: priority, label: t(PRIORITY_KEYS[priority]) })),
      pick: value => ({ priority: value as WorkItemDetail['priority'] }),
    },
    phase: { none: '', options: phases.map(phase => ({ value: phase.id, label: phase.name })), pick: value => ({ phaseId: value || null }) },
    type: { none: 'feature', options: (Object.keys(ITEM_TYPE_KEYS) as Array<WorkItemDetail['type']>).filter(type => type !== 'feature').map(type => ({ value: type, label: t(ITEM_TYPE_KEYS[type]) })), pick: value => ({ type: value as WorkItemDetail['type'] }) },
  }
  const NONE: Record<ChoiceField, string> = { assignee: 'specs.workItems.unassigned', priority: 'specs.workItems.priority.none', phase: 'specs.views.groups.noPhase', type: 'specs.workItems.type.feature' }

  const choiceRow = (field: ChoiceField, value: string, words: string) => {
    const { options, none, pick } = choices[field]
    // Somebody who left, or a phase that was not read yet: what is set stays in the list
    const all = [...(options.some(option => option.value === value) || value === none ? options : [{ value, label: words }, ...options]), { value: none, label: t(NONE[field]) }]
    return (
      <PickField
        key={field}
        id={`${uid}-${field}`}
        field={field}
        name={name(field)}
        value={value}
        words={words}
        options={all}
        canChange={may(field)}
        note={<SetThere item={item} field={field} />}
        onPick={chosen => {
          onChange(pick(chosen))
          if (chosen === none) rescue()
        }}
      />
    )
  }
  const written = (field: ItemField, props: { type?: 'date'; value: string; shown: ReactNode; isLink?: boolean; placeholder?: string; list?: string; change(next: string): ItemChange }) => (
    <WrittenField
      key={field}
      field={field}
      name={name(field)}
      canChange={may(field)}
      isOpen={open === field}
      version={item.version}
      note={<SetThere item={item} field={field} />}
      onOpen={() => setOpen(field)}
      onDone={done(field)}
      onSave={(text, version) => onChange(props.change(text), version)}
      {...props}
    />
  )
  const rows: Record<ItemField, () => ReactNode> = {
    assignee: () => choiceRow('assignee', item.assigneeId ?? '', assigneeWords(item, t) ?? t('specs.workItems.unassigned')),
    priority: () => choiceRow('priority', item.priority, t(PRIORITY_KEYS[item.priority])),
    phase: () => choiceRow('phase', item.phaseId ?? '', phases.find(phase => phase.id === item.phaseId)?.name ?? t('specs.workItems.page.phaseSet')),
    type: () => choiceRow('type', item.type, t(ITEM_TYPE_KEYS[item.type])),
    model: () => {
      const word = item.model ?? 'recommended'
      if (modelWords?.of) {
        return (
          <Row key="model" field="model" name={name('model')} forId={may('model') ? `${uid}-model` : null}>
            {may('model')
              ? <ModelWordButton id={`${uid}-model`} value={word} words={modelWords} work="build" buttonClass="item-value model-word-field" onChange={model => onChange({ model: model ?? 'recommended' })} />
              : <span className="item-value-text" data-item-field-text="model">{t(MODEL_WORD_NAMES[word])}</span>}
          </Row>
        )
      }
      return (
        <PickField
          key="model"
          id={`${uid}-model`}
          field="model"
          name={name('model')}
          value={word}
          words={t(MODEL_WORD_NAMES[word])}
          tip={modelWordTip(word, modelWords, t)}
          options={MODEL_WORDS.map(value => ({ value, label: t(MODEL_WORD_NAMES[value]) }))}
          canChange={may('model')}
          onPick={chosen => onChange({ model: chosen as ModelWord })}
        />
      )
    },
    waitsFor: () => (
      <Row key="waitsFor" field="waitsFor" name={name('waitsFor')}>
        {item.waitsFor.length > 0 && <div data-item-waits-for=""><Dependencies items={item.waitsFor} orgSlug={orgSlug} projectKey={projectKey} canRemove={canChange} saving={saving} onRemove={key => { props.onRemoveDependency(key); rescue() }} name={name('waitsFor')} /></div>}
        {open === 'waitsFor' && (
          <ItemKeyChoices id={keys} except={[item.key, ...item.waitsFor.map(one => one.key)]} find={props.findItems}>
            <AddDependency projectKey={projectKey} list={keys} saving={saving} onAdd={props.onAddDependency} onDone={() => done('waitsFor')('key')} />
          </ItemKeyChoices>
        )}
      </Row>
    ),
    blocks: () => (
      <Row key="blocks" field="blocks" name={name('blocks')}>
        <div data-item-blocks=""><Dependencies items={item.blocks} orgSlug={orgSlug} projectKey={projectKey} canRemove={false} saving={saving} name={name('blocks')} /></div>
      </Row>
    ),
    startDate: () => written('startDate', { type: 'date', value: item.startDate ?? '', shown: item.startDate ? formatDay(item.startDate, { locale }) : '', change: next => ({ startDate: next || null }) }),
    dueDate: () => written('dueDate', { type: 'date', value: item.dueDate ?? '', shown: item.dueDate ? formatDay(item.dueDate, { locale }) : '', change: next => ({ dueDate: next || null }) }),
    labels: () => {
      const words = item.labels.map(label => label.name).join(', ')
      return written('labels', { value: words, shown: words, placeholder: t('specs.workItems.fields.labelsHint'), change: next => ({ labels: parseLabels(next) }) })
    },
    parent: () => {
      const row = written('parent', {
        value: item.parentKey ?? '',
        isLink: true,
        placeholder: `${projectKey}-1`,
        list: keys,
        shown: item.parentKey && <ItemLink orgSlug={orgSlug} projectKey={projectKey} itemKey={item.parentKey} className="underline-offset-2 hover:underline" data-item-parent={item.parentKey}>{item.parentKey}</ItemLink>,
        change: next => ({ parent: next ? next.toUpperCase() : null }),
      })
      return open === 'parent' && may('parent') ? <ItemKeyChoices key="parent" id={keys} except={[item.key]} find={props.findItems}>{row}</ItemKeyChoices> : row
    },
    requirementIds: () => null,
  }

  const entries = missing.filter(field => field !== 'requirementIds')
  const more = props.more.map(group => group.filter((entry): entry is AddEntry => entry !== false)).filter(group => group.length > 0)
  const hasRows = shown.some(field => field !== 'requirementIds') || (open !== null && open !== 'requirementIds')
  if (!hasRows && !canChange) return null
  return (
    <section ref={list} aria-label={t('specs.workItems.page.fields')} className="item-fields" data-item-fields={shown.filter(field => field !== 'requirementIds').length}>
      {ITEM_FIELDS.filter(field => shown.includes(field) || open === field).map(field => rows[field]())}
      {canChange && (
        <Menu.Root modal={false}>
          <Menu.Trigger ref={add} className="item-add" data-item-add-field="" {...press.trigger}><Plus aria-hidden="true" />{t('specs.workItems.fields.add')}</Menu.Trigger>
          <Menu.Portal>
            <Menu.Content
              align="start"
              sideOffset={4}
              collisionPadding={12}
              loop
              className="page-bar-menu"
              data-item-add-entries=""
              {...press.content}
              onCloseAutoFocus={event => {
                const go = next.current
                next.current = null
                if (!go) return
                event.preventDefault()
                go()
              }}
            >
              {entries.length > 0 && (
                <Menu.Group aria-label={t('specs.workItems.page.fields')}>
                  {entries.map(field => isChoice(field) ? (
                    <Menu.Sub key={field}>
                      <Menu.SubTrigger className="page-bar-entry" onPointerLeave={intoItsList} onPointerMove={isPhone ? opensWithAPress : undefined} data-item-add={field}><span>{name(field)}</span><ChevronRight aria-hidden="true" className="rtl:rotate-180" /></Menu.SubTrigger>
                      <Menu.Portal>
                        <Menu.SubContent className="page-bar-menu" collisionPadding={12} loop aria-label={name(field)} data-item-add-list="">
                          {choices[field].options.map(option => (
                            <Menu.Item key={option.value} className="page-bar-entry" textValue={option.label} onSelect={() => onChange(choices[field].pick(option.value))} data-item-add-value={option.value}><span>{option.label}</span></Menu.Item>
                          ))}
                          {choices[field].options.length === 0 && <p className="page-bar-group">{t('specs.workItems.fields.noPhases')}</p>}
                        </Menu.SubContent>
                      </Menu.Portal>
                    </Menu.Sub>
                  ) : (
                    // The menu gives the focus back when it is gone; then the field is there, and has it
                    <Menu.Item key={field} className="page-bar-entry" onSelect={() => { next.current = () => setOpen(field) }} data-item-add={field}><span>{name(field)}</span></Menu.Item>
                  ))}
                </Menu.Group>
              )}
              {more.map(group => (
                <Menu.Group key={group[0]!.id}>
                  {group.map(entry => <Menu.Item key={entry.id} className="page-bar-entry" onSelect={() => { next.current = entry.onSelect }} data-item-add={entry.id}><entry.icon aria-hidden="true" /><span>{entry.label}</span></Menu.Item>)}
                </Menu.Group>
              ))}
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      )}
    </section>
  )
}

function AddDependency({ projectKey, list, saving, onAdd, onDone }: { projectKey: string; list: string; saving: boolean; onAdd: ItemFieldsProps['onAddDependency']; onDone(): void }) {
  const { t } = useTranslation()
  const [key, setKey] = useKept('dependency', '')
  return (
    <form
      className="flex min-w-0 items-center gap-1"
      onSubmit={event => {
        event.preventDefault()
        if (saving || !key.trim()) return
        onAdd(key.trim().toUpperCase(), () => {
          setKey(emptied(key))
          onDone()
        })
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        setKey('')
        onDone()
      }}
    >
      <input className="item-value-box" value={key} onChange={event => setKey(event.target.value)} onBlur={event => !key.trim() && !event.currentTarget.form?.contains(event.relatedTarget) && onDone()} autoFocus aria-label={t('specs.workItems.page.addDependency')} placeholder={`${projectKey}-1`} list={list} data-item-add-dependency="" />
      <SecondaryButton type="submit" className="h-7 !px-2 text-label-sm" disabled={saving || !key.trim()}>{t('specs.workItems.page.add')}</SecondaryButton>
    </form>
  )
}
