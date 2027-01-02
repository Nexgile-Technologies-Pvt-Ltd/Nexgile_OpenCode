/**
 * REG-3: what the words of a document system mean here: which of SharePoint's approval states, of Confluence's page
 * statuses or, on Data Center, of its labels say that a document is a draft, valid or replaced.
 *
 * The words are those that the copied files carry, the most used first, and those somebody mapped before. A word that
 * no file carries yet can be added. Nothing is saved before the button, and it holds for the files that are here at once.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_STATE_WORD_MAX_CHARS, KNOWLEDGE_STATE_WORDS_MAX, KNOWLEDGE_WORD_MEANINGS, type KnowledgeConnection, type KnowledgeConnectionStates, type KnowledgeWordMeaning } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { SettingsLoading } from '../components/SettingsLoading'
import { mergeSettings, saveSettings } from '../merge-settings'
import { reportSettingsProblem } from '../settings-crash'
import { connectionProblem, familyOf, type ConnectionProblem } from './connection-model'

export type StateWord = KnowledgeConnectionStates['words'][number]

export const MEANING_KEYS: Readonly<Record<KnowledgeWordMeaning, string>> = {
  draft: 'web.settings.connections.states.draft',
  valid: 'web.settings.connections.states.valid',
  replaced: 'web.settings.connections.states.replaced',
  none: 'web.settings.connections.states.none',
}

const sameWord = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The words with the meaning somebody chose for one; that word counts as mapped. */
export const withMeaning = (words: readonly StateWord[], word: string, meaning: KnowledgeWordMeaning): StateWord[] =>
  words.map((w) => (w.word === word ? { ...w, meaning, mapped: true } : w))

/** The word of the list that is typed again, or null: Add does nothing for it, and says why. */
export function knownWord(words: readonly StateWord[], typed: string): string | null {
  const word = typed.trim().replace(/\s+/g, ' ')
  return word === '' ? null : (words.find((w) => sameWord(w.word, word))?.word ?? null)
}

/** What a person typed as a word that no file carries yet; null when it is empty or already in the list. */
export function newWord(words: readonly StateWord[], typed: string): StateWord | null {
  const word = typed.trim().replace(/\s+/g, ' ')
  return word === '' || words.some((w) => sameWord(w.word, word)) ? null : { word, meaning: 'none', mapped: true, files: 0 }
}

/** What is saved: the words somebody decided. The others keep the meaning they have by themselves. */
export const mapOf = (words: readonly StateWord[]) => ({ words: words.filter((w) => w.mapped).map(({ word, meaning }) => ({ word, meaning })) })

type MappedWords = ReturnType<typeof mapOf>
/** Somebody else mapped words meanwhile: theirs with what this person decided, word by word. */
export function wordsOfBoth(mine: MappedWords, base: MappedWords, theirs: MappedWords): MappedWords {
  const byWord = ({ words }: MappedWords) => Object.fromEntries(words.map((w) => [w.word.toLowerCase(), w]))
  return { words: Object.values(mergeSettings(byWord(mine), byWord(base), byWord(theirs))) }
}

/** The sentence about where the words come from; a Confluence Cloud connection may lack the right to read them. */
export const helpKey = (kind: KnowledgeConnection['kind']): string =>
  kind === 'sharepoint' ? 'web.settings.connections.states.helpSharepoint' : kind === 'confluence_cloud' ? 'web.settings.connections.states.helpCloud' : 'web.settings.connections.states.helpDatacenter'

/** Systems whose documents have a state of their own: a tracker's tickets and the frames in Figma have none. */
export const hasStates = (kind: KnowledgeConnection['kind']): boolean => familyOf(kind) === 'sharepoint' || familyOf(kind) === 'confluence'

export function ConnectionStatesDialog({ connection, onSaved, onClose }: { connection: KnowledgeConnection; onSaved(): void; onClose(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [words, setWords] = useState<StateWord[] | null>(null)
  const [before, setBefore] = useState<MappedWords>({ words: [] })
  const [failed, setFailed] = useState<unknown>(null)
  const [typed, setTyped] = useState('')
  const [added, setAdded] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ConnectionProblem | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const another = useRef<HTMLInputElement>(null)
  const focusAtOpen = useRef<Element | null>(null)
  const params = { orgId, connectionId: connection.id }

  const load = useCallback(() => {
    setFailed(null)
    platform.call('specs.knowledgeConnections.states.get', { params: { orgId, connectionId: connection.id } }).then((r) => {
      setWords(r.words)
      setBefore(mapOf(r.words))
    }, setFailed)
  }, [orgId, connection.id])
  useEffect(load, [load])
  // The dialog opens while the words load, with the focus on Cancel. The first field gets it, unless somebody moved it
  const loaded = words !== null
  useEffect(() => {
    focusAtOpen.current = document.activeElement
  }, [])
  useEffect(() => {
    if (!loaded || document.activeElement !== focusAtOpen.current) return
    const field = list.current?.querySelector<HTMLSelectElement>('select:enabled') ?? another.current
    field?.focus()
  }, [loaded])
  // the word that was added is decided next
  useEffect(() => {
    if (added === null) return
    setAdded(null)
    Array.from(list.current?.querySelectorAll<HTMLSelectElement>('select') ?? []).at(-1)?.focus()
  }, [added])

  const add = () => {
    const word = words && newWord(words, typed)
    if (!words || !word) return
    setWords([...words, word])
    setTyped('')
    setAdded(word.word)
  }
  const known = words ? knownWord(words, typed) : null
  const save = async () => {
    if (!words || busy) return
    setBusy(true)
    setProblem(null)
    try {
      await saveSettings(mapOf(words), before, (next, expected) => platform.call('specs.knowledgeConnections.states.set', { params, body: { ...next, expected } }), wordsOfBoth)
      onSaved()
    } catch (error) {
      const found = connectionProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'connections')
      if (!found.silent) setProblem(found)
      setBusy(false)
    }
  }
  const full = (words?.filter((w) => w.mapped).length ?? 0) >= KNOWLEDGE_STATE_WORDS_MAX
  return (
    <SettingsDialog
      name="connection-states"
      wide
      scrollBody
      title={t('web.settings.connections.states.title', { name: connection.name })}
      description={<p>{t(helpKey(connection.kind))}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || words === null}>{t(busy ? 'web.settings.connections.saving' : 'web.settings.connections.save')}</PrimaryButton>
        </>
      }
    >
      {failed !== null && <LoadFailed error={failed} onRetry={load} />}
      {failed === null && words === null && <SettingsLoading />}
      {words && (
        <>
          {words.length === 0 && <p className="text-label-sm text-secondary" data-connection-no-words="">{t('web.settings.connections.states.empty')}</p>}
          <ul ref={list} aria-label={t('web.settings.connections.states.list')} className="flex flex-col divide-y divide-border">
            {words.map((w, i) => (
              <li key={w.word} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-label-sm" data-state-word={w.word}>
                <span className="flex min-w-0 flex-1 basis-48 flex-col">
                  <label htmlFor={`${id}-${i}`} className="font-medium [overflow-wrap:anywhere]">{w.word}</label>
                  <span id={`${id}-${i}-files`} className="text-caption text-secondary">{t('web.settings.connections.states.files', { count: w.files, number: formatNumber(w.files) })}</span>
                </span>
                <select
                  id={`${id}-${i}`}
                  value={w.meaning}
                  disabled={busy || (full && !w.mapped)}
                  aria-describedby={`${id}-${i}-files`}
                  onChange={(event) => setWords(withMeaning(words, w.word, KNOWLEDGE_WORD_MEANINGS.find((m) => m === event.target.value) ?? 'none'))}
                  className="h-9 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {KNOWLEDGE_WORD_MEANINGS.map((m) => (
                    <option key={m} value={m}>{t(MEANING_KEYS[m])}</option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
          {full && <p className="text-label-sm text-secondary">{t('web.settings.connections.states.full', { count: KNOWLEDGE_STATE_WORDS_MAX })}</p>}
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1.5">
              <label htmlFor={`${id}-new`} className="text-label-sm font-medium">{t('web.settings.connections.states.another')}</label>
              <input
                ref={another}
                id={`${id}-new`}
                value={typed}
                disabled={busy || full}
                maxLength={KNOWLEDGE_STATE_WORD_MAX_CHARS}
                autoComplete="off"
                onChange={(event) => setTyped(event.target.value)}
                enterKeyHint="done"
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return
                  event.preventDefault()
                  add()
                }}
                aria-describedby={known ? `${id}-known` : undefined}
                className="h-9 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
                data-state-word-new=""
              />
            </div>
            <SecondaryButton disabled={busy || full || newWord(words, typed) === null} onClick={add} data-state-word-add="">{t('web.settings.connections.states.add')}</SecondaryButton>
          </div>
          {known && <p id={`${id}-known`} role="status" dir="auto" className="text-label-sm text-secondary">{t('web.settings.connections.states.already', { word: known })}</p>}
        </>
      )}
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
