/** The example with what is chosen for it, the try, the key and the settings. It comes behind the page itself, because it has five languages in it. */
import { type ReactNode, useDeferredValue, useId, useMemo } from 'react'
import { type Code, CODE_LANGUAGES, CODE_VARIABLES, CODE_WAYS, type CodeFacts, type CodeWish, hookFor, MCP_KITS, readyCode, settingsOf } from '@nexgile/agent-spec/program-code'
import { PROGRAM_LIBRARIES_FILES, PROGRAM_LIBRARY_NAMES } from '@nexgile/agent-spec/program-libraries'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { saveText } from '../../ui/save-text.ts'
import { Segments } from '../../ui/Segments.tsx'
import { useOwnValues } from '../own-values.ts'
import { type Chosen, chosenIn, factsIn, queryOf, setLine, SHELLS } from '../chosen.ts'
import { Cannot } from './Cannot.tsx'
import { KeyForIt } from './KeyForIt.tsx'
import { OwnValues } from './OwnValues.tsx'
import { CARD, type ReadyProps } from './parts.tsx'
import { TryHere } from './TryHere.tsx'

const VALUE = 'font-mono text-mono-ui wrap-anywhere [font-variant-ligatures:none]'
const isWindows = (): boolean => /win/i.test(navigator.platform)

/** `here`: its own address, in which stands what somebody has chosen. */
export function Ready({ here, trigger, ...given }: Pick<ReadyProps, 'area' | 'me' | 'found' | 'refresh' | 'at'> & { here: string; trigger: string | null }) {
  const { address, texts: { t } } = useConsole()
  const { area, found } = given
  const chosen = chosenIn(address.query(), isWindows())
  const facts = useMemo(() => factsIn(area.id, found, trigger), [area.id, found, trigger])
  const go = (more: Partial<Chosen>): void => address.go(here + queryOf({ ...chosen, ...more }), { replace: true })
  const props: ReadyProps = { ...given, facts, chosen, go }
  const { way, language, shell } = chosen
  const own = useOwnValues(facts, chosen)
  const typed = useDeferredValue(own.wish)
  const wish: CodeWish = { ...typed, way, language, shell }
  const code = useMemo(() => readyCode(facts, wish), [facts, typed, way, language, shell])
  return (
    <div className="space-y-4">
      <Ways kind={facts.kind} chosen={way} onChoose={(way) => go({ way })} />
      <div className="grid max-w-7xl grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,3fr)]">
        <section aria-label={t('readyCode.example')} className={CARD}>
          {code.kind === 'cannot' ? (
            <Cannot {...props} why={code.why} />
          ) : (
            <>
              <CopyText
                key={`${language} ${shell} ${way}`} isGrey text={code.text.trimEnd()} name={t('readyCode.code', { language: nameOf(language) })} label={t('readyCode.copy')} copied="readyCode.copied" notCopied="readyCode.notCopied"
                above={<Segments label={t('readyCode.language')} field="language" chosen={language} options={CODE_LANGUAGES.map((id) => ({ id, name: nameOf(id) }))} onChoose={(language) => go({ language })} />}
              />
              <Before area={area} chosen={chosen} go={go} code={code} hook={typed.hook?.trim() || hookFor(facts)} />
              <OwnValues own={own} facts={facts} way={way} />
              <TryHere key={`${way} ${facts.name}`} {...props} wish={wish} own={own} />
            </>
          )}
        </section>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
          {code.kind === 'code' && <KeyForIt key={way} area={area} found={found} way={way} needs={code.needs} />}
          <Settings facts={facts} />
          <section aria-label={t('readyCode.tests')} className={CARD}>
            <p className="text-label">
              <Pill tone="good">{t('readyCode.tests')}</Pill> {t('readyCode.tests.what')}
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
export const nameOf = (language: Chosen['language']): string => (language === 'curl' ? 'cURL' : PROGRAM_LIBRARY_NAMES[language])

const CHIP = 'relative inline-flex min-h-8 max-w-full items-center rounded-full border px-3 py-0.5 text-label cursor-pointer hover:bg-fill-hover has-[:checked]:border-transparent has-[:checked]:bg-accent-tint has-[:checked]:font-semibold has-[:checked]:text-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus pointer-coarse:min-h-11'
/** What somebody wants to do: that decides about the example, the rights of the key and the try. */
function Ways({ kind, chosen, onChoose }: { kind: CodeFacts['kind']; chosen: Chosen['way']; onChoose(way: Chosen['way']): void }) {
  const { t } = useTexts()
  const name = useId()
  return (
    <fieldset className="min-w-0 max-w-7xl">
      <legend className="mb-1 flex min-h-8 items-center text-label sm:float-start sm:me-3 sm:mb-0 text-secondary pointer-coarse:min-h-11">{t('readyCode.ways')}</legend>
      <div className="flex flex-wrap gap-2">
        {CODE_WAYS.map((way) => (
          <label key={way} className={`${CHIP} ${chosen === way ? '' : 'bg-paper'}`}>
            <input type="radio" name={name} checked={chosen === way} onChange={() => onChoose(way)} className="absolute inset-0 cursor-pointer opacity-0" />
            <span className="min-w-0 break-words">{t(way === 'stream' ? `readyCode.way.stream.${kind}` : `readyCode.way.${way}`)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

type Example = Extract<Code, { kind: 'code' }>
/** What has to be there before the example runs the first time. */
function Before({ area, chosen: { language, shell }, go, code, hook }: Pick<ReadyProps, 'area' | 'chosen' | 'go'> & { code: Example; hook: string }) {
  const { t } = useTexts()
  const id = useId()
  const libraries = useAnswer('libraries.get', { params: { area: area.id } }).data
  const line = language === 'curl' ? null : (libraries?.libraries.find((one) => one.language === language)?.line ?? null)
  const kit = language !== 'curl' && code.uses.mcp ? kitLine(language) : null
  const rows: Array<[string, ReactNode]> = []
  if (language !== 'curl' && code.uses.library) {
    rows.push([
      t('readyCode.before.library'),
      line ? <code className={VALUE}>{line}</code> : <>{t('readyCode.before.file')} <a href={PROGRAM_LIBRARIES_FILES} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-2">{t('readyCode.before.file.take')}</a></>,
    ])
  }
  if (kit !== null) rows.push([t('readyCode.before.kit'), <code className={VALUE}>{kit}</code>])
  rows.push([t('readyCode.before.key'), <code className={VALUE}>{setLine(shell, CODE_VARIABLES.key)}</code>])
  if (code.listens) rows.push([t('readyCode.before.secret'), <><code className={VALUE}>{setLine(shell, CODE_VARIABLES.secret)}</code> {t('readyCode.before.secret.where')}</>])
  if (code.ownFiles.length > 0) rows.push([t('readyCode.before.files'), <><code className={VALUE}>{code.ownFiles.join(', ')}</code> {t('readyCode.before.files.why')}</>])
  if (language === 'csharp') rows.push([t('readyCode.before.project'), <code className={VALUE}>{`dotnet new ${code.listens ? 'web' : 'console'}`}</code>])
  if (code.file !== null) rows.push([t('readyCode.before.save'), <code className={VALUE}>{code.file}</code>])
  if (language !== 'curl') rows.push([t('readyCode.before.run'), <code className={VALUE}>{RUNS[language](code.file!)}</code>])
  if (code.listens) rows.push([t('readyCode.before.listens'), t('readyCode.before.listens.how', { address: hook })])
  return (
    <section aria-labelledby={id} className="space-y-2 border-t border-subtle pt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id={id} className="text-label font-semibold">{t('readyCode.before')}</h2>
        <Segments label={t('readyCode.shell')} field="shell" chosen={shell} options={SHELLS.map((id) => ({ id, name: t(`readyCode.shell.${id}`) }))} onChoose={(shell) => go({ shell })} />
      </div>
      <dl className="grid gap-x-4 gap-y-1 text-label sm:grid-cols-[max-content_minmax(0,1fr)]">
        {rows.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-secondary">{name}</dt>
            <dd className="min-w-0 wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
type Language = keyof typeof MCP_KITS
const RUNS: Readonly<Record<Language, (file: string) => string>> = { python: (file) => `python ${file}`, typescript: (file) => `node ${file}`, java: (file) => `java -cp "libs/*" ${file}`, csharp: () => 'dotnet run' }
const kitLine = (language: Language): string => {
  const { name, version } = MCP_KITS[language]
  return { python: `pip install ${name}==${version}`, typescript: `npm install ${name}@${version}`, java: `${name}:${version}`, csharp: `dotnet add package ${name} --version ${version}` }[language]
}

/** What a program of another platform is told about it. */
function Settings({ facts }: { facts: CodeFacts }) {
  const { t } = useTexts()
  const id = useId()
  const text = useMemo(() => JSON.stringify(settingsOf(facts), null, 2), [facts])
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className="text-label-lg font-semibold">{t('readyCode.settings')}</h2>
      <pre tabIndex={0} role="region" aria-labelledby={id} className="max-h-72 overflow-y-auto rounded-md border bg-fill-selected px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere [font-variant-ligatures:none]">
        <code>{visible(text)}</code>
      </pre>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => saveText(`${facts.name}.json`, `${text}\n`)}>{t('readyCode.settings.save')}</Button>
        <span className="text-label text-secondary">{t('readyCode.settings.for')}</span>
      </div>
    </section>
  )
}
