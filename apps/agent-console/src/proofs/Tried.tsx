/** Beside a check: the same on the command line, and what this area uses, with how each kind was tried by us, when and with which version. */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { useTexts } from '../state/console.tsx'
import { CopyText } from '../ui/CopyText.tsx'
import { Link } from '../ui/Link.tsx'
import { visible } from '../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { nearDayIn } from '../ui/time.ts'
import { type ProofKind, proofPath, proofsPath } from './address.ts'

export type AllProofs = Answer<'proofs.list'>
type Tried = AllProofs['tried'][number]

export function OnTheCommandLine({ kind, system }: { kind: ProofKind; system: string }) {
  const { t } = useTexts()
  return (
    <section aria-labelledby="command" className="min-w-0 space-y-3 rounded-lg border bg-paper px-4 py-4">
      <h2 id="command" className="text-label-lg font-semibold">
        {t('connections.check.command')}
      </h2>
      <p className="text-label">{t('proofs.command.what')}</p>
      <CopyText text={`bun run connection:prove ${kind} ${system}`} name={t('connections.check.command')} label={t('connections.check.command.copy')} copied="connections.check.command.copied" notCopied="connections.check.command.notCopied" />
      <ul className="list-disc space-y-1 ps-5 text-label text-secondary">
        <li>{t('proofs.command.settings')}</li>
        <li>{t('proofs.command.reads')}</li>
        <li>{t('proofs.command.writes')}</li>
      </ul>
    </section>
  )
}

/** `12.4, the program itself`. What a made-up copy calls its version says nothing about the real one. */
const withWords = ({ t }: Texts, { version, with: how }: Tried): string => {
  const said = t(`proofs.tried.${how}`)
  return version === null || how === 'made_up' ? said : t('proofs.tried.withVersion', { version: visible(version), with: said })
}
const byTitle = (a: Tried, b: Tried): number => a.title.localeCompare(b.title)

/** `open`: the page that somebody has open already. */
export function KindsTried({ area, known: { here, tried }, open = null }: { area: string; known: AllProofs; open?: { kind: ProofKind; name: string } | null }) {
  const { t } = useTexts()
  const used = tried.filter((one) => here.some(({ kind, system }) => kind === one.kind && system === one.system)).toSorted(byTitle)
  /** Its page, when the area has only one of them and that is not the open one. */
  const wayTo = ({ kind, system }: Tried): string | null => {
    const its = here.filter((one) => one.kind === kind && one.system === system)
    const one = its.length === 1 ? its[0]! : null
    return its.length === 0 ? null : one === null ? proofsPath(area) : open?.kind === one.kind && open.name === one.name ? null : proofPath(area, one.kind, one.name)
  }
  return (
    <section aria-labelledby="tried" className="min-w-0 space-y-3 rounded-lg border bg-paper py-4">
      <h2 id="tried" className="px-4 text-label-lg font-semibold">
        {t('proofs.tried')}
      </h2>
      <p className="px-4 text-label text-secondary">{t(used.length === 0 ? 'proofs.tried.none' : 'proofs.tried.what')}</p>
      {used.length > 0 && <TriedTable label={t('proofs.tried')} rows={used} wayTo={wayTo} />}
      {tried.length > used.length && (
        <details className="px-4 text-label">
          <summary className="min-h-8 cursor-pointer py-1 font-medium pointer-coarse:min-h-11">{t('proofs.tried.all', { count: tried.length })}</summary>
          <div className="-mx-4 pt-2">
            <TriedTable label={t('proofs.tried.all', { count: tried.length })} rows={tried.toSorted(byTitle)} wayTo={() => null} hasKind />
          </div>
        </details>
      )}
    </section>
  )
}

function TriedTable({ label, rows, wayTo, hasKind = false }: { label: string; rows: readonly Tried[]; wayTo(one: Tried): string | null; hasKind?: boolean }) {
  const texts = useTexts()
  const { t, language } = texts
  return (
    <Table label={label} look="tiny" isInCard columns={[{ id: 'kind', name: t('proofs.tried.column.kind'), className: '@xs:w-[35%]' }, { id: 'on', name: t('proofs.tried.column.on') }, { id: 'with', name: t('proofs.tried.column.with') }]}>
      {rows.map((one) => {
        const to = wayTo(one)
        return (
          <Row key={`${one.kind} ${one.system}`} data-tried={`${one.kind} ${one.system}`}>
            <RowName>
              {to === null ? (
                visible(one.title)
              ) : (
                <Link to={to} className="underline underline-offset-2">
                  {visible(one.title)}
                </Link>
              )}
              {hasKind && <span className="block text-secondary">{t(`proofs.kind.${one.kind}`)}</span>}
            </RowName>
            <Cell of="on" className="@xs:whitespace-nowrap">{nearDayIn(language, one.on)}</Cell>
            <Cell of="with">{withWords(texts, one)}</Cell>
          </Row>
        )
      })}
    </Table>
  )
}
