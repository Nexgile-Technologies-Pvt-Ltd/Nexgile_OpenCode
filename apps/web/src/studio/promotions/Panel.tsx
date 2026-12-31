/** What stands beside the list of the branches: a new one, one that waits or that came in, or nothing, as the address says (BLD-9). */
import { useMemo, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import type { StudioBranch, StudioBranches } from '@nexgile/platform-client'
import { Notice } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { stepTitles, type Form } from '../changes/comparison'
import { LINK } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD } from '../layout'
import { Bring } from './Bring'
import type { Around } from './decide'
import { formOf } from './Look'
import { One } from './One'
import type { Params } from './use-look'
import { bringPath } from './words'

export interface PanelProps {
  client: StudioClient
  params: Params
  orgSlug: string
  list: StudioBranches
  here: StudioBranch
  query: URLSearchParams
  around: Around
  files: PackageFiles
  /** What the server of the repository is called. */
  host: string
  /** Something was done: what is said, and about which one the panel is from now on (null: none). */
  onDone(said: string, promotion: string | null): void
  /** Draws the whole of what changes under both columns, when the address asks for it. */
  renderBelow(draw: (form: Form) => ReactNode): ReactNode
}

export function Panel({ model, below, ...props }: Omit<PanelProps, 'renderBelow' | 'around'> & { model: PackageModel; /** The place under both columns. */ below: HTMLElement | null }) {
  const { t } = useTranslation()
  const { query, list, here, orgSlug, params } = props
  const around = useMemo<Around>(() => ({ t, model, titles: stepTitles(model) }), [t, model])
  const form = formOf(query)
  const renderBelow = (draw: (form: Form) => ReactNode) => (form && below ? createPortal(draw(form), below) : null)
  const [bring, into] = [query.get('bring'), query.get('into')]
  if (bring) return <One key={bring} {...props} around={around} renderBelow={renderBelow} id={bring} />
  const target = list.branches.find(({ id }) => id === into)
  if (target && target.id !== here.id) return <Bring key={target.id} {...props} around={around} renderBelow={renderBelow} into={target} />
  if (!into) return null
  return <div className={CARD} data-no-such-branch=""><Notice>{t('studio.promotions.noBranch')}</Notice><p><ShellLink href={bringPath(orgSlug, params.projectId)} className={LINK}>{t('studio.promotions.close')}</ShellLink></p></div>
}
