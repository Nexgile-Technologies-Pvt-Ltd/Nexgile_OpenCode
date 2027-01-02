/** From the entry beside the graph to its page in the tab Entries, where all of it can be read and somebody decides. */
import { useTranslation } from 'react-i18next'
import { ArrowRight } from 'lucide-react'
import type { GraphEntry } from '@nexgile/agent-ontology/graph'
import { SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'

/** `hrefOf`: the address of the tab Entries with this query. */
export function WholeEntry({ entry: { kind, id, state }, mayDecide, hrefOf }: { entry: GraphEntry; mayDecide: boolean; hrefOf(search: string): string }) {
  const { t } = useTranslation()
  return (
    <ShellLink href={hrefOf(new URLSearchParams({ entry: `${kind}/${id}` }).toString())} className={`${SECONDARY_BUTTON_CLASS} w-fit gap-1.5`} data-whole-entry="">
      {t(mayDecide && state !== 'approved' ? 'companyMap.graph.beside.decide' : 'companyMap.graph.beside.read')}<ArrowRight aria-hidden="true" className="size-4 rtl:rotate-180" />
    </ShellLink>
  )
}
