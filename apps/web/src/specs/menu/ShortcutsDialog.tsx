/** SHL-1: the keys of Specs in one place: `?` opens it, and so does the menu of the project. */
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { isMac } from '@/lib/platform'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { agentShortcutLabel } from '../agent/chat/drawer-state'
import { groupsOf, MENU_GROUPS, type Place } from '../components/project-places'
import { searchShortcutLabel } from '../search/model'
import { takesLetters } from './letter-keys'

/** `?`, wherever it is on the keyboard; not while the person writes. */
export function useQuestionMark(isOn: boolean, open: () => void): void {
  useEffect(() => {
    if (!isOn) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '?' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || event.isComposing || event.repeat) return
      if (takesLetters(event.target) || document.querySelector('dialog[open], [role="menu"]')) return
      event.preventDefault()
      open()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isOn, open])
}

export interface ShortcutsDialogProps {
  label: string
  places: readonly Place[]
  /** `search/search-name.ts` */
  searchName: string
  /** The keys that are one letter or sign work. */
  lettersOn: boolean
  onLetters(on: boolean): void
  withAgent: boolean
  onClose(): void
}

export function ShortcutsDialog({ label, places, searchName, lettersOn, onLetters, withAgent, onClose }: ShortcutsDialogProps) {
  const { t } = useTranslation()
  // in the order of the menu
  const inOrder = [...places.filter(place => place.id === 'home'), ...groupsOf(MENU_GROUPS, places).flatMap(group => group.places)]
  // where something of a list is open: a message, a work item, an open point (EAS-3)
  const steps = [
    { id: 'next', words: t('specs.menu.keys.next'), key: 'J' },
    { id: 'previous', words: t('specs.menu.keys.previous'), key: 'K' },
  ]
  const others = [
    { id: 'search', words: searchName, keys: searchShortcutLabel(isMac) },
    ...(withAgent ? [{ id: 'agent', words: t('specs.menu.keys.agent'), keys: agentShortcutLabel(isMac) }] : []),
  ]
  return (
    <SettingsDialog name="shortcuts" title={label} onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>}>
      <dl className="project-keys" data-shortcuts="">
        {inOrder.filter(place => place.letter).map(place => (
          <div key={place.id} data-shortcut={place.id} data-off={lettersOn ? undefined : ''}>
            <dt>{t(place.name)}</dt>
            <dd><Then first="G" then={place.letter!.toUpperCase()} words={t('specs.menu.keys.then')} /></dd>
          </div>
        ))}
        {steps.map(({ id, words, key }) => <div key={id} data-shortcut={id} data-off={lettersOn ? undefined : ''}><dt>{words}</dt><dd><kbd>{key}</kbd></dd></div>)}
        {others.map(({ id, words, keys }) => <div key={id} data-shortcut={id}><dt>{words}</dt><dd><kbd>{keys}</kbd></dd></div>)}
        <div data-shortcut="keys" data-off={lettersOn ? undefined : ''}><dt>{t('specs.menu.keys.this')}</dt><dd><kbd>?</kbd></dd></div>
      </dl>
      <label className="project-keys-switch">
        <input type="checkbox" role="switch" checked={lettersOn} onChange={event => onLetters(event.target.checked)} data-letter-keys="" />
        <span>
          {t('specs.menu.keys.letters')}
          <small>{t('specs.menu.keys.lettersSays')}</small>
        </span>
      </label>
    </SettingsDialog>
  )
}

const Then = ({ first, then, words }: { first: string; then: string; words: string }) => <><kbd>{first}</kbd> {words} <kbd>{then}</kbd></>
