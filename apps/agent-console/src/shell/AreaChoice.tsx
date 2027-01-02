/** In which area the person works, in the frame of every page, and the way to another one. */
import { useEffect, useId, useState, type ComponentType } from 'react'
import { withLateTexts } from '../i18n/index.ts'
import type { AreaOfMe } from '../pages/index.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { nameInList } from '../ui/ForTests.tsx'
import { Icon } from '../ui/Icon.tsx'
import type { AreaDialogProps } from './AreaDialog.tsx'
import { byName, MANY_AREAS } from './areas.ts'
import { SELECT } from './select.ts'

export interface AreaChoiceProps {
  areas: readonly AreaOfMe[]
  area: AreaOfMe | null
  /** The same page in another area. */
  pathOf(area: AreaOfMe): string
  /** The word "Area" is only heard. */
  isNarrow?: boolean
}

let loaded: ComponentType<AreaDialogProps> | null = null
/** Its code comes after the page, and only for somebody with many areas. */
const load = async (): Promise<void> => void (loaded ??= (await withLateTexts(import('./AreaDialog.tsx'), 'elsewhere', 'shell.areas')).AreaDialog)

export function AreaChoice({ areas, area, pathOf, isNarrow = false }: AreaChoiceProps) {
  const { address } = useConsole()
  const { t, language } = useTexts()
  const id = useId()
  const [open, setOpen] = useState<{ Dialog: ComponentType<AreaDialogProps> } | null>(null)
  /** The code did not come, such as without a network. Then it is a list like everybody's. */
  const [isPlain, setPlain] = useState(false)
  const look = `${SELECT} ${isNarrow ? 'max-w-40 sm:max-w-60' : ''}`
  const isMany = areas.length > MANY_AREAS && !isPlain
  useEffect(() => {
    if (isMany) load().catch(() => {})
  }, [isMany])
  useEffect(() => {
    if (isPlain) document.getElementById(id)?.focus()
  }, [isPlain])
  const show = () => void load().then(() => setOpen({ Dialog: loaded! }), () => setPlain(true))
  return (
    <div className="flex min-w-0 items-center gap-2">
      <label id={`${id}-name`} htmlFor={id} className={isNarrow ? 'sr-only' : 'text-label text-secondary'}>
        {t('shell.area')}
      </label>
      {isMany ? (
        <button type="button" id={id} aria-labelledby={`${id}-name ${id}`} aria-haspopup="dialog" onClick={show} className={`${look} flex items-center gap-2 hover:bg-fill-hover`}>
          <span className="min-w-0 truncate" title={area?.name}>{area?.name ?? t('shell.chooseArea')}</span>
          <Icon name="down" className="size-4 shrink-0" />
        </button>
      ) : (
        <select id={id} value={area?.id ?? ''} onChange={({ target }) => address.go(pathOf(areas.find((one) => one.id === target.value)!))} className={look}>
          {area === null && <option value="">{t('shell.chooseArea')}</option>}
          {byName(areas, language).map((one) => (
            <option key={one.id} value={one.id}>
              {nameInList(t, one)}
            </option>
          ))}
        </select>
      )}
      {open && <open.Dialog areas={areas} area={area} pathOf={pathOf} onClose={() => setOpen(null)} />}
    </div>
  )
}
