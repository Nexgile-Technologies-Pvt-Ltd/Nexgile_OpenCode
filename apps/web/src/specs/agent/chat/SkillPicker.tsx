/**
 * AGT-3.2: the question box with its skills (`skill-menu.ts`): the "/" menu, the skills the page suggests above the
 * box, and the skill chosen for the next question with its ×.
 *
 * The box stays a text box (a multi-line one cannot be a combobox): while the menu is open it names the list
 * (`aria-controls`, `aria-autocomplete="list"`) and the active option (`aria-activedescendant`), and a polite live
 * region says how many skills match. The arrows move the active option from the box, Enter chooses it, Escape closes
 * the menu only (the drawer stays open), and a click chooses without leaving the box. The list is also a listbox of
 * its own that Tab reaches (it scrolls, so a keyboard must be able to reach it): the same keys work there, and Escape
 * or a choice brings the focus back to the box. Its options never take the focus.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type Ref, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Sparkles } from 'lucide-react'
import type { SkillCategoryName } from '@nexgile/platform-client'
import { useFieldSizingFallback } from '@/hooks/useFieldSizingFallback'
import { SKILL_CATEGORY_KEYS } from '../../skills/skills-model'
import { filterSkills, flatSkills, menuMove, slashQueryAt, suggestedSkills, withoutSlash, type ChatSkill, type SkillGroup, type SkillsState, type SlashQuery } from './skill-menu'

/** What the box needs to offer skills; absent while skills are off (`specs.agent_chat_skills`). */
export interface SkillOffer {
  state: SkillsState
  /** The categories the page suggests (none on the Agent page). */
  categories: readonly SkillCategoryName[]
  /** Reads the list (again after a minute, or at once with `force`). */
  load(opts?: { force?: boolean }): void
}

export interface MenuState {
  query: SlashQuery
  active: number
}

/** The menu's list as drawn: its states, its groups by category and the active option. */
export function SkillMenuList({
  id,
  state,
  groups,
  active,
  query,
  onPick,
  onKey,
  onLeave,
}: {
  id: string
  state: SkillsState
  groups: readonly SkillGroup[]
  active: number
  query: string
  onPick(skill: ChatSkill): void
  /** A key pressed while the list has the focus (the box's keys). */
  onKey?(e: KeyboardEvent<HTMLElement>): void
  /** The focus left the list for `next`. */
  onLeave?(next: EventTarget | null): void
}) {
  const { t } = useTranslation()
  const flat = flatSkills(groups)
  const status =
    state.status === 'failed'
      ? t('specs.agent.chat.skills.failed')
      : state.status !== 'ready' && state.skills.length === 0
        ? t('specs.agent.chat.skills.loading')
        : state.skills.length === 0
          ? t('specs.agent.chat.skills.none')
          : flat.length === 0
            ? t('specs.agent.chat.skills.noMatch', { query })
            : null
  // the active option stays in view as the arrows move it
  useEffect(() => {
    if (typeof document !== 'undefined') document.getElementById(`${id}-o${active}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [id, active])
  // as wide as the card the text box is in: what lies behind it at the edge (New chat, the × of what the question is
  // about) is covered whole, and no strip of a few pixels of it stays that can be pressed by mistake
  const box = 'absolute -inset-x-3 bottom-full z-dropdown mb-1 rounded-md border border-border bg-background p-1 shadow-elev-2'
  // a press inside never takes the focus from the box (which would close the menu)
  const keepFocus = (e: SyntheticEvent) => e.preventDefault()
  if (status !== null) {
    return (
      <div onMouseDown={keepFocus} className={box} data-chat-skill-menu="">
        <p className="px-2 py-1.5 text-label-sm text-foreground/70" data-chat-skill-menu-status={state.status}>
          {status}
        </p>
      </div>
    )
  }
  return (
    <div
      id={id}
      role="listbox"
      aria-label={t('specs.agent.chat.skills.menuLabel')}
      tabIndex={0}
      {...(flat[active] ? { 'aria-activedescendant': `${id}-o${active}` } : {})}
      onMouseDown={keepFocus}
      onKeyDown={onKey}
      onBlur={(e) => onLeave?.(e.relatedTarget)}
      className={`${box} max-h-72 overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-accent`}
      data-chat-skill-menu=""
    >
      {groups.map((g) => {
        const groupId = `${id}-${g.category}`
        return (
          <div key={g.category} role="group" aria-labelledby={groupId} className="flex flex-col">
            <div id={groupId} role="presentation" className="px-2 pb-0.5 pt-1.5 text-label-sm font-semibold text-foreground/65">
              {t(SKILL_CATEGORY_KEYS[g.category].label)}
            </div>
            {g.skills.map((s) => {
              const i = flat.indexOf(s)
              const on = i === active
              return (
                <div
                  key={s.id}
                  id={`${id}-o${i}`}
                  role="option"
                  aria-selected={on}
                  onClick={() => onPick(s)}
                  className={`flex min-w-0 cursor-pointer flex-col rounded px-2 py-1 text-label-sm ${on ? 'bg-accent/15' : 'hover:bg-foreground/[0.05]'}`}
                  data-chat-skill-option={s.name}
                  {...(on ? { 'data-active': '' } : {})}
                >
                  <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                    <span className="min-w-0 break-words font-medium">{s.title}</span>
                    <span className="text-foreground/65">/{s.name}</span>
                    {s.builtin && <span className="text-foreground/65">{t('specs.agent.chat.skills.builtin')}</span>}
                    {s.library && <span className="text-foreground/65">{t('specs.skills.page.library')}</span>}
                  </span>
                  {s.description && <span className="line-clamp-2 break-words text-foreground/70">{s.description}</span>}
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

/** The box asks for the list as soon as it shows, so the suggestions of a page that has some are on their way from its first moment. */
export const isOnTheWay = ({ state, categories }: SkillOffer): boolean => categories.length > 0 && (state.status === 'idle' || state.status === 'loading')

/** The skills the page suggests, as buttons above the box; the chosen one is pressed. */
export function SuggestedSkills({ skills, isLoading = false, chosen, onChoose }: { skills: readonly ChatSkill[]; isLoading?: boolean; chosen: ChatSkill | null; onChoose(skill: ChatSkill | null): void }) {
  const { t } = useTranslation()
  const labelId = useId()
  if (skills.length === 0) return isLoading ? <div data-answer-waits="" /> : null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5" role="group" aria-labelledby={labelId} data-chat-skill-suggestions="">
      <span id={labelId} className="text-label-sm text-foreground/70">
        <Sparkles aria-hidden className="hidden size-4 shrink-0 text-accent" />
        {t('specs.agent.chat.skills.suggested')}
      </span>
      {skills.map((s) => {
        const on = chosen?.id === s.id
        return (
          <button
            key={s.id}
            type="button"
            aria-pressed={on}
            title={s.description ?? undefined}
            onClick={() => onChoose(on ? null : s)}
            className={`max-w-full truncate rounded-full border px-2 py-0.5 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${on ? 'border-accent bg-accent/10 font-medium' : 'border-border hover:bg-foreground/[0.04]'}`}
            data-chat-skill-suggestion={s.name}
          >
            {on && <Check aria-hidden className="hidden size-3.5 shrink-0" />}
            {s.title}
          </button>
        )
      })}
    </div>
  )
}

/** The skill the next question carries, with its × (the focus goes back to the box). */
export function ChosenSkill({ skill, onRemove }: { skill: ChatSkill; onRemove(): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 items-center gap-1.5 self-start rounded-md border border-accent/40 bg-accent/10 px-2 py-0.5 text-label-sm" data-chat-skill={skill.name}>
      <span className="min-w-0 truncate">
        {t('specs.agent.chat.skills.chosen')} <span className="font-medium">{skill.title}</span>
      </span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={t('specs.agent.chat.skills.remove', { title: skill.title })}
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-foreground/70 hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-chat-skill-remove=""
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  )
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value)
  else if (ref && typeof ref === 'object') (ref as { current: T | null }).current = value
}

export interface QuestionBoxProps {
  id: string
  hintId: string
  value: string
  placeholder: string
  tooLong: boolean
  /** The text typed, with the caret after it (null when the box set the text itself, as a chosen skill does). */
  onDraft(text: string, caret: number | null): void
  /** AGT-4.3: a pasted screenshot is attached. */
  onPaste?(e: ClipboardEvent<HTMLTextAreaElement>): void
  /** Enter, as in every box where a person asks something; Shift+Enter begins a line, and Ctrl+Enter or ⌘Enter sends too. */
  onSubmit(e: SyntheticEvent): void
  questionRef?: Ref<HTMLTextAreaElement>
  /** The menu and the suggestions; null while skills are off. */
  offer: SkillOffer | null
  /** The box has its place at the lower end of the panel (#1854): it is lower, and the suggestions stand in the chat above it. */
  isDocked?: boolean
  /** The skill the next question carries. It shows with its × even while skills are off (switched off after it was
   * chosen), so the person can remove what the send is refused for. */
  chosen?: ChatSkill | null
  onChoose?(skill: ChatSkill | null): void
}

/** The question box; with skills on, its "/" menu, the page's suggested skills and the chosen skill. */
export function QuestionBox({ id, hintId, value, placeholder, tooLong, onDraft, onPaste, onSubmit, questionRef, offer, isDocked = false, chosen = null, onChoose }: QuestionBoxProps) {
  const { t } = useTranslation()
  const box = useRef<HTMLTextAreaElement | null>(null)
  useFieldSizingFallback(box, value)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const listId = `${id}-skills`
  const state = offer?.state
  const groups = useMemo(() => (menu && state ? filterSkills(state.skills, menu.query.query) : []), [menu, state])
  const flat = useMemo(() => flatSkills(groups), [groups])
  const suggested = useMemo(() => (offer ? suggestedSkills(offer.state.skills, offer.categories) : []), [offer])
  const load = offer?.load
  // the list is read when the box shows with skills on, for the page's suggestions
  useEffect(() => {
    load?.()
  }, [load])
  const setBox = useCallback(
    (node: HTMLTextAreaElement | null) => {
      box.current = node
      assignRef(questionRef, node)
    },
    [questionRef],
  )

  // the text and caret where Escape closed the menu: it stays closed until one of them changes (focusing the box
  // again, as Escape from the list does, would otherwise reopen it)
  const dismissed = useRef<{ text: string; caret: number } | null>(null)

  // the "/…" at the caret opens or narrows the menu; elsewhere it closes
  const follow = (text: string, caret: number) => {
    if (!offer) return
    const was = dismissed.current
    if (was && was.text === text && was.caret === caret) return
    dismissed.current = null
    const q = slashQueryAt(text, caret)
    if (!q) return setMenu(null)
    setMenu((m) => {
      if (!m) {
        // opening: read the list again when it is old, at once after a failed read
        offer.load(offer.state.status === 'failed' ? { force: true } : {})
        return { query: q, active: 0 }
      }
      return m.query.query === q.query && m.query.start === q.start ? { ...m, query: q } : { query: q, active: 0 }
    })
  }

  // after a choice the caret goes where the "/…" was, with the render that shows the new text: a key pressed next
  // finds it there
  const caretTo = useRef<{ text: string; caret: number } | null>(null)
  useLayoutEffect(() => {
    const to = caretTo.current
    const node = box.current
    if (!to || !node || to.text !== value) return
    caretTo.current = null
    node.focus()
    node.setSelectionRange(to.caret, to.caret)
  })

  const choose = (skill: ChatSkill) => {
    if (!offer || !menu || !onChoose) return
    const next = withoutSlash(value, menu.query)
    setMenu(null)
    onDraft(next.draft, null)
    onChoose(skill)
    caretTo.current = { text: next.draft, caret: next.caret }
  }

  // the menu's keys, from the box or from the list (`inList`: Escape and a choice bring the focus back to the box)
  const menuKeys = (e: KeyboardEvent<HTMLElement>, inList: boolean) => {
    if (!menu) return
    if (e.key === 'Escape') {
      // closes the menu only: the drawer reads a handled Escape as not its own
      e.preventDefault()
      setMenu(null)
      dismissed.current = { text: value, caret: box.current?.selectionStart ?? value.length }
      if (inList) box.current?.focus()
      return
    }
    const moved = menuMove(menu.active, flat.length, e.key)
    if (moved !== null) {
      e.preventDefault()
      setMenu({ ...menu, active: moved })
      return
    }
    if (((e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) || (inList && e.key === ' ')) && flat[menu.active]) {
      e.preventDefault()
      choose(flat[menu.active]!)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      setMenu(null)
      onSubmit(e)
      return
    }
    menuKeys(e, false)
    // The Enter that takes a word of an input method, or a skill of the menu, sends nothing; nor does one while the skills are being read
    if (e.key !== 'Enter' || e.defaultPrevented || e.shiftKey || e.altKey || e.nativeEvent.isComposing) return
    if (menu && state?.status === 'loading') return e.preventDefault()
    setMenu(null)
    onSubmit(e)
  }

  // the focus moving between the box and its list keeps the menu; anywhere else closes it
  const isList = (node: EventTarget | null) => node instanceof Element && node.id === listId
  const activeId = menu && flat[menu.active] ? `${listId}-o${menu.active}` : undefined
  const open = menu !== null && offer !== null
  return (
    <>
      {!isDocked && offer && onChoose && (
        <SuggestedSkills
          skills={suggested}
          isLoading={isOnTheWay(offer)}
          chosen={chosen}
          onChoose={(skill) => {
            onChoose(skill)
            // the question is still to be written
            if (skill) box.current?.focus()
          }}
        />
      )}
      {chosen && onChoose && (
        <ChosenSkill
          skill={chosen}
          onRemove={() => {
            onChoose(null)
            box.current?.focus()
          }}
        />
      )}
      <div className="relative flex min-w-0 flex-col">
        <textarea
          ref={setBox}
          id={id}
          rows={isDocked ? 2 : 3}
          data-keeps-itself=""
          value={value}
          onChange={(e) => {
            onDraft(e.target.value, e.target.selectionStart)
            follow(e.target.value, e.target.selectionStart ?? e.target.value.length)
          }}
          onSelect={(e) => {
            const node = e.currentTarget
            if (node.selectionStart === node.selectionEnd) follow(node.value, node.selectionStart)
            else setMenu(null)
          }}
          onBlur={(e) => {
            if (!isList(e.relatedTarget)) setMenu(null)
          }}
          onKeyDown={onKeyDown}
          enterKeyHint="send"
          {...(onPaste ? { onPaste } : {})}
          placeholder={placeholder}
          aria-describedby={hintId}
          aria-invalid={tooLong ? true : undefined}
          {...(offer ? { 'aria-autocomplete': 'list' as const } : {})}
          {...(open && flat.length > 0 ? { 'aria-controls': listId } : {})}
          {...(activeId ? { 'aria-activedescendant': activeId } : {})}
          // a request of several lines, as **Draft with agent** writes one, is seen whole
          className={`chat-question-box field-sizing-content w-full rounded-md border bg-background px-2 py-1.5 ${isDocked ? 'max-h-40 min-h-16' : 'max-h-[40dvh] min-h-17'} text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${tooLong ? 'border-destructive' : 'border-border'}`}
          data-chat-question=""
        />
        {open && state && (
          <SkillMenuList
            id={listId}
            state={state}
            groups={groups}
            active={menu.active}
            query={menu.query.query}
            onPick={choose}
            onKey={(e) => menuKeys(e, true)}
            onLeave={(next) => {
              if (next !== box.current) setMenu(null)
            }}
          />
        )}
      </div>
      {offer && (
        <p className="sr-only" aria-live="polite" data-chat-skill-live="">
          {!open || state?.status !== 'ready' ? '' : flat.length > 0 ? t('specs.agent.chat.skills.matches', { count: flat.length }) : t('specs.agent.chat.skills.noMatch', { query: menu.query.query })}
        </p>
      )}
    </>
  )
}
