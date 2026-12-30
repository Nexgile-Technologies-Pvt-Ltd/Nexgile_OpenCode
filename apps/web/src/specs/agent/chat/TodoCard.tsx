/**
 * LIV-2: the agent's to-do list over the answer it writes: what is done, what it is at and what comes. The list is changed in
 * place. In one of more than seven lines the finished ones are one line, which opens. Where an answer broke off, the line it
 * was at says so.
 */
import type { AgentChatMessage, AgentChatTodo, AgentChatTodoLine } from '@nexgile/platform-client'
import { ChevronRight, Circle, CircleCheck, CircleMinus, CirclePause, LoaderCircle, type LucideIcon } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useOpenPart } from './open-parts'
import { todoCount, todoFolded } from './progress'

export const PRESSED = 'outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** Something goes on: a ring that turns, or for somebody who wants less motion a dot. */
export function GoesOn() {
  return (
    <>
      <LoaderCircle aria-hidden="true" className="size-4 shrink-0 text-accent motion-safe:animate-spin motion-reduce:hidden" data-goes-on="" />
      <span aria-hidden="true" className="hidden size-4 shrink-0 items-center justify-center motion-reduce:flex">
        <span className="size-2 rounded-full bg-accent" />
      </span>
    </>
  )
}

type Look = AgentChatTodoLine['state'] | 'stopped'
const LOOKS: Record<Exclude<Look, 'doing'>, { icon: LucideIcon; mark: string; words: string }> = {
  done: { icon: CircleCheck, mark: 'text-success', words: 'text-foreground/80' },
  open: { icon: Circle, mark: 'text-foreground/65', words: 'text-foreground' },
  left_out: { icon: CircleMinus, mark: 'text-foreground/65', words: 'text-foreground/70 line-through' },
  stopped: { icon: CirclePause, mark: 'text-info', words: 'font-semibold text-foreground' },
}
const STATE_WORDS: Record<Look, string> = {
  done: 'specs.agent.chat.progress.state.done',
  doing: 'specs.agent.chat.progress.state.doing',
  open: 'specs.agent.chat.progress.state.open',
  left_out: 'specs.agent.chat.progress.state.leftOut',
  stopped: 'specs.agent.chat.progress.state.stopped',
}

function Line({ line, status, count }: { line: AgentChatTodoLine; status: AgentChatMessage['status']; /** TIM-1: how far it is with it: "9 of 14". */ count?: string | undefined }) {
  const { t } = useTranslation()
  // what was being done when the answer ended is not being done any more
  const look: Look = line.state !== 'doing' || status === 'streaming' ? line.state : status === 'done' ? 'open' : 'stopped'
  const { icon: Icon, mark, words } = look === 'doing' ? { icon: null, mark: '', words: 'font-semibold text-foreground' } : LOOKS[look]
  return (
    <li className="flex min-w-0 items-start gap-2 py-0.5" data-todo-line={line.id} data-todo-state={look} aria-current={look === 'doing' ? 'step' : undefined}>
      <span className="flex h-[1.5em] shrink-0 items-center">{Icon ? <Icon aria-hidden="true" className={`size-4 shrink-0 ${mark}`} /> : <GoesOn />}</span>
      <span className={`min-w-0 wrap-anywhere leading-normal ${words}`} dir="auto">
        <span className="sr-only">{t(STATE_WORDS[look])} </span>
        {line.words}
        {count && <span className="tabular-nums" data-todo-line-count="">, {count}</span>}
        {look === 'stopped' && <span className="font-normal text-foreground/70"> {t('specs.agent.chat.progress.stoppedHere')}</span>}
      </span>
    </li>
  )
}

export interface TodoCardProps {
  message: Pick<AgentChatMessage, 'id' | 'status'>
  todo: AgentChatTodo
}

export function TodoCard({ message, todo }: TodoCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const { done, total } = todoCount(todo)
  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 rounded-lg border border-border bg-raised px-3 py-2 text-label-sm" data-answer-todo="">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 pb-0.5">
        <h3 id={`${id}-title`} className="font-semibold">{t('specs.agent.chat.progress.todo')}</h3>
        <span className="tabular-nums text-foreground/80" data-todo-count="">{t('specs.agent.chat.progress.todoDone', { done, total })}</span>
      </div>
      <TodoLines message={message} todo={todo} />
    </section>
  )
}

/** The lines of the list. `count`: what stands behind one of them (TIM-1). */
export function TodoLines({ message, todo, count }: TodoCardProps & { count?: { id: string; words: string } | null }): ReactNode {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, toggle] = useOpenPart(message.id, 'done')
  const { folded, shown } = todoFolded(todo)
  const lines = (of: readonly AgentChatTodoLine[]) => of.map((line) => <Line key={line.id} line={line} status={message.status} count={count?.id === line.id ? count.words : undefined} />)
  return (
    <>
      {folded.length > 0 && (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={isOpen}
          aria-controls={`${id}-done`}
          className={`flex min-h-6 w-full items-center gap-2 rounded-sm text-start text-foreground/80 hover:text-accent pointer-coarse:min-h-11 ${PRESSED}`}
          data-todo-fold={folded.length}
        >
          <ChevronRight aria-hidden="true" className={`size-4 shrink-0 motion-safe:transition-transform ${isOpen ? 'rotate-90' : 'rtl:rotate-180'}`} />
          {t(folded.every((l) => l.state === 'done') ? 'specs.agent.chat.progress.folded' : 'specs.agent.chat.progress.foldedMixed', { count: folded.length })}
        </button>
      )}
      <ul id={`${id}-done`} hidden={folded.length === 0 || !isOpen} className="min-w-0">{folded.length > 0 && isOpen && lines(folded)}</ul>
      <ul className="min-w-0">{lines(shown)}</ul>
      {todo.more > 0 && <p className="ps-6 text-foreground/70" data-todo-more="">{t('specs.agent.chat.progress.more', { count: todo.more })}</p>}
    </>
  )
}
