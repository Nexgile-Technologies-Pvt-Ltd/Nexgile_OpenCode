/**
 * What the code editor says of the suggestions while somebody types (SHW-7): above the code which model is asked and what this person used today, or why nothing
 * comes; below it the keys, which can be pressed too, and what never goes to a model. Nothing while the suggestions are off.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { MoreHorizontal, TriangleAlert } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import type { CodeCompletionTrouble } from '@nexgile/shared/protocol'
import { languageName } from '@/components/app-shell/status-bar-state'
import { amountOf } from '@/components/automations/task-limit-fields'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { navigate, routes } from '@/lib/navigate'
import { isMac } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { useFeatureOn, useRoleAllows } from '@/host'
import { useReconnectCount } from '@/hooks/useReconnectCount'
import { changeOwnChoice, CODE_COMPLETION_FEATURE, isSuggestedIn, readSuggestions, useSuggestions } from '@/code-completion/store'
import type { monaco } from './monaco'
import { suggestIn, SUGGESTION_KEYS } from './suggest-as-you-type'
import { ctrlKeyName } from '@nexgile/ui/shortcut-label'

type Editor = monaco.editor.IStandaloneCodeEditor

/** The suggestions of one editor: asked for while they are on for this person. `isWritten`: the file can be changed here. */
export function useSuggestionsIn(editorRef: React.RefObject<Editor | null>, groupId: string, isWritten: boolean): { isShown: boolean; isVisible: boolean } {
  const isOn = useFeatureOn(CODE_COMPLETION_FEATURE)
  const mayAsk = useRoleAllows('workbench:completeCode')
  const reconnects = useReconnectCount()
  const isAllowed = isOn && mayAsk
  React.useEffect(() => {
    if (isAllowed) void readSuggestions()
  }, [isAllowed, reconnects])
  const { state } = useSuggestions()
  const isShown = isAllowed && isWritten && state?.isOn === true && state.trouble !== 'off'
  const [isVisible, setVisible] = React.useState(false)
  React.useEffect(() => {
    const editor = editorRef.current
    if (isShown && editor) return suggestIn(editor, setVisible)
    return undefined
  }, [isShown, editorRef, groupId])
  return { isShown, isVisible }
}

const TROUBLE = {
  noModel: 'workbench.suggest.noModel',
  dayLimit: 'workbench.suggest.dayLimit',
  budget: 'workbench.suggest.budget',
  slow: 'workbench.suggest.slow',
  failed: 'workbench.suggest.failed',
} as const satisfies Partial<Record<CodeCompletionTrouble, string>>

export function SuggestionsHead({ path, languageId }: { path: string; languageId: string }) {
  const { t, i18n } = useTranslation()
  const { state, trouble: last, hidden, isAsking, own } = useSuggestions()
  if (!state) return null
  const language = languageName(languageId)
  const trouble = state.trouble ?? last
  const amount = (usd: number) => amountOf(usd, i18n.language)
  const model = !state.model ? null : state.chosen ? state.model.name : t('workbench.suggest.fastModel', { name: state.model.name })
  const isOffHere = !isSuggestedIn(languageId)
  const says = own.isOff ? t('workbench.suggest.offForYou')
    : own.offFor.includes(languageId) ? t('workbench.suggest.offFor', { language })
      : hidden.has(path) ? t('workbench.suggest.hidden')
        : trouble && trouble in TROUBLE ? t(TROUBLE[trouble as keyof typeof TROUBLE], { amount: amount(state.dayUsd) }) : null
  return (
    <div role="group" aria-label={t('workbench.suggest.title')} data-testid="suggestions-head" className="flex shrink-0 items-center gap-x-3 border-b border-separator py-1 pl-3 pr-1.5 text-label-sm">
      <span className="min-w-0 truncate font-semibold">{t('workbench.suggest.title')}</span>
      <span className="ml-auto flex min-w-0 items-center gap-1.5 text-secondary">
        {/* Read out is only what went wrong: a question and its cost come every few seconds */}
        <span role="status" className="sr-only">{says}</span>
        {isAsking && <span title={t('workbench.suggest.asking')} aria-hidden="true" className="flex shrink-0"><Spinner className="text-label-sm" /></span>}
        {says && !isOffHere && !hidden.has(path) && <TriangleAlert className="size-3.5 shrink-0 text-info" aria-hidden="true" />}
        <span aria-hidden={!!says} data-suggestions={says ? 'trouble' : 'cost'} className="min-w-0 truncate" title={says ?? undefined}>
          {says ?? (model && t('workbench.suggest.today', { model, amount: amount(state.todayUsd) }))}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={t('workbench.suggest.options')} title={t('workbench.suggest.options')} className="flex size-6 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground">
            <MoreHorizontal className="size-4" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuCheckboxItem checked={!own.isOff && !own.offFor.includes(languageId)} disabled={own.isOff} onCheckedChange={is => changeOwnChoice({ offFor: is ? own.offFor.filter(one => one !== languageId) : [...own.offFor, languageId] })}>
              {t('workbench.suggest.inLanguage', { language })}
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={!own.isOff} onCheckedChange={is => changeOwnChoice({ isOff: !is })}>{t('workbench.suggest.forMe')}</DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => navigate(routes.view.settings('ai'))}>{t('workbench.suggest.settings')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </div>
  )
}

/** The keys that work while a suggestion shows. They can be pressed too, and the cursor stays in the code. */
export function SuggestionKeys({ editorRef, path, languageId, isVisible }: { editorRef: React.RefObject<Editor | null>; path: string; languageId: string; isVisible: boolean }) {
  const { t } = useTranslation()
  const now = useSuggestions()
  if (!isSuggestedIn(languageId, now) || now.hidden.has(path)) return null
  const keys = [
    { key: 'Tab', words: t('workbench.suggest.take'), command: SUGGESTION_KEYS.take },
    { key: isMac ? '⌘ →' : `${ctrlKeyName()} →`, words: t('workbench.suggest.oneWord'), command: SUGGESTION_KEYS.word },
    { key: 'Esc', words: t('workbench.suggest.drop'), command: SUGGESTION_KEYS.drop },
  ]
  return (
    <div data-testid="suggestion-keys" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-separator px-3 py-1.5 text-label-sm text-secondary">
      {keys.map(({ key, words, command }) => (
        <button
          key={key}
          type="button"
          // The keyboard has the keys themselves, in the code
          tabIndex={-1}
          aria-disabled={!isVisible}
          onPointerDown={event => event.preventDefault()}
          onMouseDown={event => event.preventDefault()}
          onClick={() => { if (isVisible) editorRef.current?.trigger('suggestions', command, {}) }}
          className={cn('flex items-center gap-1.5 rounded-md py-0.5', isVisible ? 'text-foreground hover:bg-fill-hover' : 'cursor-default')}
        >
          <Kbd>{key}</Kbd>
          <span>{words}</span>
        </button>
      ))}
      <span className="min-w-0">{t('workbench.suggest.neverSent')}</span>
    </div>
  )
}
