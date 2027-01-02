/** A JSON file as a tree (BLD-5): each part opens and closes, a closed one stands in one line, and what does not fit the shape of the file is marked where it stands. */
import { useDeferredValue, useId, useMemo, useState } from 'react'
import { useMoreLines } from '@nexgile/ui/page-search'
import { type JsonNode } from '@nexgile/agent-spec/json-text'
import { useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { FIELD } from '../ui/field.ts'
import { visible } from '../ui/outside.ts'
import { Said } from '../ui/Voice.tsx'
import { childrenOf, countOf, foundIn, isBranch, lineOf, type Misfit, type Unfit, unfitIn } from './json-tree.ts'

/** So many entries of one part stand there at first, and so many more with each press. */
const SHOWN = 200
/** With fewer lines, people see at once what is there. */
const MANY = 20

export function JsonTree({ root, misfits, label }: { root: JsonNode; misfits: readonly Misfit[]; /** What the tree is, for whoever hears it. */ label: string }) {
  const { t } = useTexts()
  const [looked, setLooked] = useState('')
  const letters = useDeferredValue(looked)
  const unfit = useMemo(() => unfitIn(root, misfits), [root, misfits])
  const found = useMemo(() => foundIn(root, letters), [root, letters])
  const isLong = useMemo(() => linesOf(root, MANY) >= MANY, [root])
  const count = found === null ? null : countOf(root, found)
  return (
    <div className="min-w-0 space-y-2">
      {isLong && (
        <label className="block text-label">
          <span className="mb-1 block text-secondary">{t('written.tree.find')}</span>
          <input type="search" value={looked} autoComplete="off" onChange={(event) => setLooked(event.target.value)} className={`${FIELD} sm:max-w-80`} />
        </label>
      )}
      <Said className="text-label text-secondary empty:hidden">{count !== null && t('written.tree.found', { count })}</Said>
      {count !== 0 && (
        // the signs of JSON stand from the left to the right, whatever stands between them. It scrolls in its own place, so the keyboard has to reach it
        <div role="region" tabIndex={0} aria-label={label} dir="ltr" className="max-h-[75vh] overflow-y-auto rounded-lg border border-subtle bg-paper p-3 font-mono text-label">
          <ul>
            <Part key={found === null ? 'all' : letters} node={root} name={null} depth={0} isLast isOnlyInList={false} unfit={unfit} found={found} />
          </ul>
        </div>
      )}
    </div>
  )
}

interface PartProps {
  node: JsonNode
  name: string | null
  depth: number
  isLast: boolean
  /** The parts beside it are entries of the whole file, which is a list. */
  isOnlyInList: boolean
  unfit: Unfit
  found: ReadonlySet<JsonNode> | null
}

const MARK = 'rounded-sm bg-destructive-tint px-0.5'

function Part({ node, name, depth, isLast, isOnlyInList, unfit, found }: PartProps) {
  const { t, language } = useTexts()
  const id = useId()
  // the file itself is open, and in a file with names what it names: an entry of a list stands in one line until somebody opens it
  const [isOpen, setOpen] = useState(depth === 0 || (depth === 1 && !isOnlyInList) || found !== null || unfit.holds.has(node))
  const [shown, setShown] = useMoreLines(SHOWN)
  const isUnfit = unfit.at.has(node)
  const begin = name === null ? '' : `${visible(name)}: `
  const end = isLast ? '' : ','
  if (!isBranch(node))
    return (
      <li className="ps-6 wrap-anywhere whitespace-pre-wrap">
        <span className={isUnfit ? MARK : undefined}>
          {begin}
          <bdi>{visible(node.raw)}</bdi>
        </span>
        {isUnfit && <span className="sr-only"> {t('written.unfit.here')}</span>}
        {end}
      </li>
    )
  const children = childrenOf(node)
  const missing = unfit.missing.get(node) ?? []
  if (children.length === 0 && missing.length === 0 && !node.isCut)
    return (
      <li className="ps-6">
        <span className={isUnfit ? MARK : undefined}>
          {begin}
          {node.kind === 'object' ? '{}' : '[]'}
        </span>
        {isUnfit && <span className="sr-only"> {t('written.unfit.here')}</span>}
        {end}
      </li>
    )
  const [opens, closes] = node.kind === 'object' ? ['{', '}'] : ['[', ']']
  const wanted = found === null ? children : children.filter(({ node: child }) => found.has(child))
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  const left = wanted.length - shown
  return (
    <li>
      <button type="button" aria-expanded={isOpen} aria-controls={id} onClick={() => setOpen(!isOpen)} className="flex min-h-6 w-full items-start rounded-sm text-start hover:bg-fill-hover pointer-coarse:min-h-11 pointer-coarse:py-2.5">
        <span aria-hidden className="w-6 shrink-0 text-center text-secondary">
          {isOpen ? '▾' : '▸'}
        </span>
        <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">
          <span className={isUnfit ? MARK : undefined}>{begin}</span>
          {isOpen ? (
            <>
              {opens}
              {node.kind === 'list' && (
                <span className="text-secondary">
                  {' '}
                  <span aria-hidden>{number(children.length)}</span>
                  <span className="sr-only">{t('written.tree.entries', { count: children.length })}</span>
                </span>
              )}
            </>
          ) : (
            lineOf(node, unfit).map(({ text, isUnfit: isWrong }, at) => (
              <span key={at} className={isWrong ? MARK : undefined}>
                <bdi>{visible(text)}</bdi>
                {isWrong && <span className="sr-only"> {t('written.unfit.here')}</span>}
              </span>
            ))
          )}
          {isOpen ? '' : end}
        </span>
      </button>
      <div id={id} className="empty:hidden">
        {isOpen && (
          <>
            <ul className="ps-4">
              {wanted.slice(0, shown).map(({ name: called, node: child }, at) => (
                <Part key={at} node={child} name={called} depth={depth + 1} isLast={child === children.at(-1)?.node} isOnlyInList={depth === 0 && node.kind === 'list'} unfit={unfit} found={found} />
              ))}
              {missing.map((one) => (
                <li key={one} className="ps-6">
                  <span className={`${MARK} wrap-anywhere`}>
                    {visible(one)} <span className="font-sans">{t('written.unfit.missing')}</span>
                  </span>
                </li>
              ))}
              {node.isCut && (
                <li className="ps-6 text-secondary">
                  <span aria-hidden>…</span>
                  <span className="sr-only">{t('written.tree.cut')}</span>
                </li>
              )}
            </ul>
            {left > 0 && (
              <p className="my-2 ps-10 font-sans">
                <Button onClick={() => setShown(shown + SHOWN)}>{t('written.tree.more', { count: Math.min(left, SHOWN), all: number(wanted.length) })}</Button>
              </p>
            )}
            <p className="ps-6">
              {closes}
              {end}
            </p>
          </>
        )}
      </div>
    </li>
  )
}

/** Counted up to there: a file of half a million characters is not read through for it. */
function linesOf(node: JsonNode, most: number): number {
  let count = 1
  for (const { node: child } of childrenOf(node)) {
    if (count >= most) break
    count += linesOf(child, most - count)
  }
  return count
}
