/** The way back for a start that the area has changed or made: to what the package or the settings file says, or away with one that a page has made. */
import type { TextKey } from '../../i18n/index.ts'
import { GoBack, type SettingButtonProps } from '../../settings/pages/SettingButtons.tsx'
import { useTexts } from '../../state/console.tsx'

interface GoAwayProps extends SettingButtonProps {
  title: string
  isOwn: boolean
  /** What goes away with it. */
  more: Readonly<Record<'toFile' | 'remove' | 'toPackage', TextKey>>
  onDone(): void
  /** Somebody is asked whether to take it away: true, and false when they go back. */
  onGoing?(is: boolean): void
}

export function GoAway({ title, isOwn, more, onDone, onGoing, ...props }: GoAwayProps) {
  const { t } = useTexts()
  const { setting } = props
  if (setting.change === null || setting.value === null || setting.may === 'locked') return isOwn && setting.file !== null ? <p className="text-label text-secondary">{t('schedules.ofFile')}</p> : null
  const kind = setting.file !== null ? 'toFile' : isOwn ? 'remove' : 'toPackage'
  return (
    <GoBack
      {...props}
      to={0}
      words={{ label: t(`schedules.${kind}`), title: t(`schedules.${kind}.title`, { title }), confirm: t(`schedules.${kind}.now`), more: <p className="text-label">{t(more[kind])}</p>, said: '' }}
      onOpen={() => onGoing?.(true)}
      onClose={() => onGoing?.(false)}
      onDone={onDone}
    />
  )
}
