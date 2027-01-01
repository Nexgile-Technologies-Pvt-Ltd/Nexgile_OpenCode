/** What the pages about changed settings ask the Runtime for, and when they ask again. */
import { useRef } from 'react'
import { maySee, type AreaOfMe } from '../../pages/index.ts'
import { useAnswer } from '../../state/console.tsx'
import type { Proposal, Setting } from '../words.ts'
import type { SettingButtonProps } from './SettingButtons.tsx'

const NONE: readonly never[] = []

export function useSettings(area: AreaOfMe, me: { id: string }, askMore: () => void, { every }: { every?: number } = {}) {
  const params = { area: area.id }
  // without the part there is no such list, and a page may show what it knows all the same: the settings of a chat program
  const isOff = area.features !== undefined && !area.features.includes('settings')
  const asked = useAnswer('settings.list', { params }, { every, waits: isOff })
  const known = isOff ? { ...asked, refresh: async () => {} } : asked
  const refresh = (): void => {
    void known.refresh()
    askMore()
  }
  const settings: readonly Setting[] = known.data?.settings ?? NONE
  const proposals: readonly Proposal[] = known.data?.proposals ?? NONE
  const newest = useRef(settings)
  newest.current = settings
  const mayChange = maySee({ needs: 'settings.set' }, area.roles)
  const shared: Omit<SettingButtonProps, 'setting' | 'proposals'> & { proposals: readonly Proposal[] } = { area: area.id, me: me.id, proposals, at: known.at, refresh }
  return {
    known, settings, proposals, mayChange, shared,
    /** For what is on its way off the page: it is not drawn again with what the page knows now. */
    settingsNow: () => newest.current,
    /** The setting of this change, when somebody can go back to it. */
    wayBack({ number, name }: { number: number; name: string }): Setting | null {
      const setting = settings.find((one) => one.name === name)
      return mayChange && setting && (setting.may === 'free' || setting.may === 'stricter') && setting.change?.number !== number ? setting : null
    },
  }
}
