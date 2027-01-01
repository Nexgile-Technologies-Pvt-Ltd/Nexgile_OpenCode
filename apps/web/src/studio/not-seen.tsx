/** What somebody is told of projects that are only for their own people, where they look after something that such a project has too. */
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../format'

/** Behind a sentence that says how many projects there are in `all`. */
export const notSeen = (t: (key: string, values: Record<string, string | number>) => string, unseen: number, all: number): string =>
  unseen === 0 ? '' : t(unseen === all ? 'studio.notSeen.all' : 'studio.notSeen.some', { count: unseen, number: formatNumber(unseen) })

/** Beside a list with the projects that the person sees. */
export function MoreNotSeen({ unseen, seen }: { unseen: number; seen: number }) {
  const { t } = useTranslation()
  if (unseen === 0) return null
  return <p className="text-label-sm text-secondary" data-not-seen={unseen}>{t(seen === 0 ? 'studio.notSeen.only' : 'studio.notSeen.more', { count: unseen, number: formatNumber(unseen) })}</p>
}

/** Before a skill or a shared text is deleted: what becomes of it in the projects that have it. */
export function WhoKeeps({ text: { uses, unseen } }: { text: { uses: readonly unknown[]; unseen: number } }) {
  const { t } = useTranslation()
  const all = uses.length + unseen
  return <p>{all === 0 ? t('studio.texts.removeText') : `${t('studio.texts.removeUsed', { count: all, number: formatNumber(all) })} ${notSeen(t, unseen, all)}`}</p>
}
