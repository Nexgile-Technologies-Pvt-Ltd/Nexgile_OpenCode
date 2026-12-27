/**
 * DOC-7: the card of a structure the agent proposes for the specification: the folders as a tree with what belongs in each, the specs and
 * documents that go into them, the specs that Create makes, and the new documents of the answer that have a card of their own below. Once created, each new spec is a link, and **Write the new specs** asks
 * the agent to go on with them.
 */
import { useTranslation } from 'react-i18next'
import type { AgentChatProposal } from '@nexgile/platform-client'
import { FilePlus2, FileText, Folder, FolderPlus } from 'lucide-react'
import { SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../components/parts'
import { specPath } from '../../paths'
import type { ChatPlace } from './answer'
import { plainClick } from './answer-changes'
import { cardsInFolder, structureRows, type StructureProposal } from './structure'

const ROW = 'flex min-w-0 items-start gap-1.5'
const ICON = 'mt-0.5 size-3.5 shrink-0'

export function ProposedStructure({ proposal, proposals, place, onFollow, onWrite, busy }: {
  proposal: StructureProposal
  /** All of the answer: its new documents show in the folders they go into. */
  proposals: readonly AgentChatProposal[]
  place: ChatPlace | null
  onFollow?(): void
  /** Asks the agent to write the specs that Create made; absent where the chat went on since. */
  onWrite?: (() => void) | undefined
  busy: boolean
}) {
  const { t } = useTranslation()
  const made = proposal.applied?.structure?.specs ?? []
  const rows = structureRows(proposal.folders).map((row) => ({ ...row, cards: cardsInFolder(proposal.folders, row.index, proposals) }))
  const slugOf = (title: string) => made.find((s) => s.title === title.trim())?.slug
  return (
    <>
      <ul className="flex max-h-96 min-w-0 flex-col gap-1.5 overflow-auto rounded bg-foreground/[0.03] p-2 text-label-sm" tabIndex={0} aria-label={t('specs.agent.chat.proposal.structureLabel')} data-proposal-structure="">
        {rows.map(({ folder, level, index, cards }) => (
          <li key={index} className="flex min-w-0 flex-col gap-0.5" style={{ paddingInlineStart: `${level * 0.875}rem` }} data-structure-folder={folder.name} data-structure-level={level}>
            <div className={ROW}>
              {folder.there ? <Folder aria-hidden className={`${ICON} text-foreground/60`} /> : <FolderPlus aria-hidden className={`${ICON} text-accent`} />}
              <p className="min-w-0 break-words">
                <span className="font-medium">{folder.name}</span>{' '}
                <span className="text-foreground/65">{t(folder.there ? 'specs.agent.chat.proposal.structureThere' : 'specs.agent.chat.proposal.structureNew')}</span>
                {folder.description && <span className="block text-foreground/70">{folder.description}</span>}
              </p>
            </div>
            {folder.entries.length + folder.specs.length + cards.length > 0 && (
              <ul className="flex min-w-0 flex-col gap-0.5 ps-5">
                {folder.entries.map((entry) => (
                  <li key={entry.id} className={ROW} data-structure-entry={entry.id}>
                    <FileText aria-hidden className={`${ICON} text-foreground/60`} />
                    <p className="min-w-0 break-words">
                      {entry.title} <span className="text-foreground/65">{t('specs.agent.chat.proposal.structureMoves')}</span>
                    </p>
                  </li>
                ))}
                {folder.specs.map((spec) => {
                  const slug = slugOf(spec.title)
                  return (
                    <li key={spec.title} className={ROW} data-structure-spec={spec.title}>
                      <FilePlus2 aria-hidden className={`${ICON} text-accent`} />
                      <p className="min-w-0 break-words">
                        {slug && place ? (
                          <ShellLink href={specPath(place.orgSlug, place.projectKey, slug)} className="text-accent underline underline-offset-2" onClick={(event) => plainClick(event) && onFollow?.()} data-structure-spec-link={slug}>
                            {spec.title}
                          </ShellLink>
                        ) : (
                          spec.title
                        )}{' '}
                        <span className="text-foreground/65">{t(spec.type === 'bugfix' ? 'specs.agent.chat.proposal.structureNewBugfix' : 'specs.agent.chat.proposal.structureNewSpec')}</span>
                        {spec.about && <span className="block text-foreground/70">{spec.about}</span>}
                      </p>
                    </li>
                  )
                })}
                {cards.map((card) => (
                  <li key={card.id} className={ROW} data-structure-card={card.id}>
                    <FilePlus2 aria-hidden className={`${ICON} text-accent`} />
                    <p className="min-w-0 break-words">
                      {card.title} <span className="text-foreground/65">{t(card.applied ? 'specs.agent.chat.proposal.structureCardCreated' : 'specs.agent.chat.proposal.structureCard')}</span>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {!proposal.applied && (
        <p className="text-label-sm text-foreground/70" data-proposal-note="">
          {t('specs.agent.chat.proposal.structureNote')}
          {rows.some((row) => row.cards.some((card) => !card.applied)) && <> {t('specs.agent.chat.proposal.structureCardsNote')}</>}
        </p>
      )}
      {made.length > 0 && onWrite && (
        <SecondaryButton className="h-7 self-start px-2 text-label-sm" disabled={busy} onClick={onWrite} data-structure-write="">
          {t('specs.agent.chat.proposal.structureWrite')}
        </SecondaryButton>
      )}
    </>
  )
}
