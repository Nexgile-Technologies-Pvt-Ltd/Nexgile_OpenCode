/** The left side of a design for emails: its name, the simple way with colours, a logo and lines above and below the text, or an own HTML with named places (STP-3). */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { bytesOfBase64, type CleanHtml, MAIL_DESIGN_LIMITS as L, type MailDesign, NEEDED_PLACES } from '@nexgile/agent-spec/mail-designs'
import { MAIL_LANGUAGES, type MailLanguage } from '@nexgile/agent-spec/schema'
import { STUDIO_MAIL_DESIGN_LIMITS } from '@nexgile/platform-client'
import { UNREADABLE } from '@nexgile/ui/typed-number'
import { formatLanguageName, formatNumber } from '../../format'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { NumberField } from '../../shell/NumberInput'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS, LINK, SaidHere } from '../changes/parts'
import { Card } from '../content-rules/parts'
import { FIELD, Labelled, saidOf, Segments } from '../judges/parts'
import { SUMMARY } from '../layout'
import { addressOfPicture, CHOSEN_TYPES, nameOfPicture, type NoPicture, pictureOf } from './pictures'
import type { Written } from './use-design'
import { firstHtml, OPTIONAL_PLACES, placesList } from './words'

const SMALL = 'h-8 shrink-0 text-label-sm max-md:h-11'
/** Findings that one list shows before somebody asks for all of them. */
const FEW = 8

interface LookProps {
  written: Written
  change: ((next: Partial<Written>) => void) | null
  wrong: ReadonlyMap<string, string>
  /** What the cleaning makes of the own HTML. Null: there is none. */
  clean: CleanHtml | null
  /** The pages that may stand in front of ours. */
  fronts: readonly string[]
  settingsHref: string
}

const wrongAt = (wrong: LookProps['wrong'], path: string): string | undefined => wrong.get(path) ?? [...wrong].find(([at]) => at.startsWith(`${path}.`))?.[1]
const roomIn = ({ logo, pictures }: MailDesign, without?: string): number =>
  L.pictureBytes - [...(logo && without !== 'logo' ? [logo] : []), ...Object.entries(pictures ?? {}).filter(([name]) => name !== without).map(([, one]) => one)].reduce((sum, { data }) => sum + bytesOfBase64(data), 0)

export function Look({ written, change, wrong, clean, fronts, settingsHref }: LookProps) {
  const { t } = useTranslation()
  const { title, design } = written
  const isOwn = design.html !== undefined
  /** The own HTML of somebody who looks at the simple way for a moment. */
  const before = useRef<Pick<MailDesign, 'html' | 'pictures'>>({})
  const set = (next: Partial<MailDesign>) => change?.({ design: without({ ...design, ...next }) })
  const turn = (way: 'simple' | 'html') => {
    if (way === 'html') return set(before.current.html === undefined ? { html: firstHtml(design) } : before.current)
    before.current = { html: design.html, ...(design.pictures && { pictures: design.pictures }) }
    set({ html: undefined, pictures: undefined })
  }
  const looks = <Looks design={design} set={change && set} wrong={wrong} />
  return (
    <Card title={t(isOwn ? 'studio.mailDesigns.own.title' : 'studio.mailDesigns.simple.title')} name="look" aside={(
      <Segments name="way" label={t('studio.mailDesigns.way')} value={isOwn ? 'html' : 'simple'} disabled={!change} options={[['simple', t('studio.mailDesigns.simple.short')], ['html', t('studio.mailDesigns.own.short')]]} onChange={turn} />
    )}>
      <TextField id="mail-design-title" label={t('studio.mailDesigns.name')} hint={t('studio.mailDesigns.nameHint')} value={title} maxLength={STUDIO_MAIL_DESIGN_LIMITS.title} autoComplete="off" disabled={!change} error={wrong.has('title') ? t('studio.mailDesigns.nameMissing') : null} onChange={(event) => change?.({ title: event.target.value })} data-design-title="" />
      {isOwn ? (
        <>
          <OwnHtml design={design} set={change && set} clean={clean} problem={wrongAt(wrong, 'html')} />
          <Pictures design={design} set={change && set} wrong={wrong} />
          <details open={['colours', 'logo', 'texts'].some((part) => wrongAt(wrong, part) !== undefined) || undefined} data-design-more=""><summary className={SUMMARY}>{t('studio.mailDesigns.own.more')}</summary><div className="mt-3 flex min-w-0 flex-col gap-3">{looks}</div></details>
        </>
      ) : looks}
      <Front front={design.front} fronts={fronts} set={change && set} settingsHref={settingsHref} />
    </Card>
  )
}

type SetDesign = ((next: Partial<MailDesign>) => void) | null
/** A field that is not there is another thing than one with nothing in it. */
const without = (design: { [Field in keyof MailDesign]: MailDesign[Field] | undefined }): MailDesign => Object.fromEntries(Object.entries(design).filter(([, value]) => value !== undefined)) as MailDesign

// ── colours, a logo, and what stands above and below ─────────────────────────

function ColourField({ name, label, value, problem, onChange }: { name: string; label: string; value: string; problem: string | undefined; onChange: ((value: string) => void) | null }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <Labelled id={id} label={label} {...(problem !== undefined && { problem })}>
      <div className="flex min-w-0 items-center gap-2">
        <input type="color" aria-label={t('studio.mailDesigns.simple.choose', { what: label })} value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'} disabled={!onChange} onChange={(event) => onChange?.(event.target.value)} className={`size-9 shrink-0 cursor-pointer rounded-md border border-[color:var(--border-control)] bg-background p-1 max-md:size-11 ${FOCUS}`} data-colour-choice={name} />
        <input {...saidOf(id, undefined, problem)} dir="ltr" autoComplete="off" spellCheck={false} maxLength={7} value={value} disabled={!onChange} onChange={(event) => onChange?.(event.target.value.trim())} className={`${FIELD} h-9 w-full font-mono text-label-sm max-md:h-11`} data-colour={name} />
      </div>
    </Labelled>
  )
}

function Looks({ design, set, wrong }: { design: MailDesign; set: SetDesign; wrong: LookProps['wrong'] }) {
  const { t } = useTranslation()
  const { colours, texts } = design
  const inOrder = MAIL_LANGUAGES.filter((language) => texts[language] !== undefined)
  const write = (language: MailLanguage, words: { header: string; footer: string } | undefined) =>
    set?.({ texts: Object.fromEntries(MAIL_LANGUAGES.flatMap((one) => { const now = one === language ? words : texts[one]; return now ? [[one, now]] : [] })) })
  return (
    <>
      <div className="grid min-w-0 gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(9.5rem, 1fr))' }}>
        <ColourField name="header" label={t('studio.mailDesigns.simple.headerColour')} value={colours.header} problem={wrongAt(wrong, 'colours.header')} onChange={set && ((header) => set({ colours: { ...colours, header } }))} />
        <ColourField name="button" label={t('studio.mailDesigns.simple.buttonColour')} value={colours.button} problem={wrongAt(wrong, 'colours.button')} onChange={set && ((button) => set({ colours: { ...colours, button } }))} />
      </div>
      <OnePicture name="logo" label={t('studio.mailDesigns.simple.logo')} design={design} set={set} wrong={wrong} />
      {MAIL_LANGUAGES.map((language) => {
        const words = texts[language]
        const name = formatLanguageName(language)
        if (!words) return set && <SecondaryButton key={language} className={`${SMALL} w-fit`} onClick={() => write(language, { ...texts[inOrder[0]!]! })} data-texts-add={language}>{t('studio.mailDesigns.simple.addLanguage', { language: name })}</SecondaryButton>
        return (
          <fieldset key={language} className="flex min-w-0 flex-col gap-3" data-texts={language}>
            <legend className="sr-only">{name}</legend>
            <TextField id={`mail-design-header-${language}`} label={t('studio.mailDesigns.simple.header', { language: name })} hint={language === inOrder[0] ? t('studio.mailDesigns.simple.headerHint') : undefined} value={words.header} maxLength={L.header} autoComplete="off" disabled={!set} error={wrongAt(wrong, `texts.${language}.header`) ?? null} onChange={(event) => write(language, { ...words, header: event.target.value })} />
            <Labelled id={`mail-design-footer-${language}`} label={t('studio.mailDesigns.simple.footer', { language: name })} {...(language === inOrder[0] && { hint: t('studio.mailDesigns.simple.footerHint') })} problem={wrongAt(wrong, `texts.${language}.footer`)}>
              <textarea {...saidOf(`mail-design-footer-${language}`, language === inOrder[0], wrongAt(wrong, `texts.${language}.footer`))} rows={3} dir="auto" value={words.footer} maxLength={L.footer} disabled={!set} onChange={(event) => write(language, { ...words, footer: event.target.value })} className={`${FIELD} w-full py-1.5 text-label-sm`} />
            </Labelled>
            {set && inOrder.length > 1 && <SecondaryButton className={`${SMALL} w-fit`} onClick={() => write(language, undefined)} data-texts-remove={language}>{t('studio.mailDesigns.simple.removeLanguage', { language: name })}</SecondaryButton>}
          </fieldset>
        )
      })}
    </>
  )
}

const WHY_NOT: Readonly<Record<NoPicture, string>> = { too_large: 'studio.mailDesigns.picture.tooLarge', no_picture: 'studio.mailDesigns.picture.none', no_room: 'studio.mailDesigns.picture.noRoom' }

const LEAST_WIDTH = 16
const MOST_WIDTH = 600

function OnePicture({ name, label, design, set, wrong }: { name: string; label: string; design: MailDesign; set: SetDesign; wrong: LookProps['wrong'] }) {
  const { t } = useTranslation()
  const id = useId()
  const [why, setWhy] = useState<NoPicture | null>(null)
  const isLogo = name === 'logo'
  const picture = isLogo ? design.logo : design.pictures?.[name]
  const put = (next: MailDesign['logo']) => {
    if (isLogo) return set?.({ logo: next })
    const { [name]: _, ...others } = design.pictures ?? {}
    const all = next ? { ...design.pictures, [name]: next } : others
    set?.({ pictures: Object.keys(all).length > 0 ? all : undefined })
  }
  const choose = async (file: File | undefined) => {
    if (!file) return
    const made = await pictureOf(file, { alt: picture?.alt ?? (isLogo ? design.texts.en?.header ?? design.texts.de?.header ?? '' : ''), isLogo, room: roomIn(design, name) })
    setWhy(typeof made === 'string' ? made : null)
    if (typeof made !== 'string') put(made)
  }
  const place = isLogo ? 'logo' : `pictures.${name}`
  const said = why ? t(WHY_NOT[why], { room: formatNumber(L.pictureBytes / 1_000) }) : wrong.get(place) ?? wrong.get(`${place}.data`)
  return (
    <div className="flex min-w-0 flex-col gap-2" data-design-picture={name}>
      <Labelled id={id} label={label} {...(isLogo && { hint: t('studio.mailDesigns.picture.hint') })} problem={said}>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {picture && <img src={addressOfPicture(picture)} alt="" className="h-9 max-w-32 rounded border border-border object-contain p-1 forced-color-adjust-none" style={{ backgroundColor: design.colours.header }} />}
          <input {...saidOf(id, isLogo, said)} type="file" accept={CHOSEN_TYPES} disabled={!set} onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = '' }} className={`min-w-0 flex-1 basis-40 text-label-sm file:me-2 file:h-8 file:rounded-md file:border file:border-solid file:border-border file:bg-background file:px-3 file:text-label-sm file:font-medium ${FOCUS}`} />
          {picture && set && <SecondaryButton className={SMALL} aria-label={t('studio.mailDesigns.picture.removeName', { name: label })} onClick={() => { setWhy(null); put(undefined) }}>{t('studio.mailDesigns.picture.remove')}</SecondaryButton>}
        </div>
      </Labelled>
      {picture && (
        <div className="grid min-w-0 grid-cols-[1fr_6rem] gap-3">
          <TextField id={`${id}-alt`} label={t('studio.mailDesigns.picture.alt')} value={picture.alt} maxLength={L.header} autoComplete="off" disabled={!set} error={wrong.get(`${place}.alt`)} onChange={(event) => put({ ...picture, alt: event.target.value })} />
          <NumberField
            id={`${id}-width`} isWhole least={LEAST_WIDTH} most={MOST_WIDTH} label={t('studio.mailDesigns.picture.width')} value={picture.width} disabled={!set} onChange={(width) => put({ ...picture, width: width ?? UNREADABLE })}
            error={picture.width === UNREADABLE ? t('common.number.range', { least: formatNumber(LEAST_WIDTH), most: formatNumber(MOST_WIDTH) }) : undefined}
          />
        </div>
      )}
    </div>
  )
}

function Pictures({ design, set, wrong }: { design: MailDesign; set: SetDesign; wrong: LookProps['wrong'] }) {
  const { t } = useTranslation()
  const id = useId()
  const [why, setWhy] = useState<NoPicture | null>(null)
  const names = Object.keys(design.pictures ?? {})
  const hasRoom = names.length + (design.logo ? 1 : 0) < L.pictures
  const add = async (file: File | undefined) => {
    if (!file) return
    const made = await pictureOf(file, { alt: '', isLogo: false, room: roomIn(design) })
    setWhy(typeof made === 'string' ? made : null)
    if (typeof made !== 'string') set?.({ pictures: { ...design.pictures, [nameOfPicture(file.name, names)]: made } })
  }
  if (names.length === 0 && !set) return null
  return (
    <div role="group" aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3" data-design-pictures={names.length}>
      <h3 id={`${id}-title`} className="text-label-sm font-medium">{t('studio.mailDesigns.own.pictures')}</h3>
      {names.map((name) => <OnePicture key={name} name={name} label={`<img src="picture:${name}">`} design={design} set={set} wrong={wrong} />)}
      {set && hasRoom && (
        <Labelled id={id} label={t('studio.mailDesigns.own.addPicture')} hint={t('studio.mailDesigns.own.addPictureHint')} problem={why ? t(WHY_NOT[why], { room: formatNumber(L.pictureBytes / 1_000) }) : wrong.get('pictures')}>
          <input {...saidOf(id, true, why ?? wrong.get('pictures'))} type="file" accept={CHOSEN_TYPES} onChange={(event) => { void add(event.target.files?.[0]); event.target.value = '' }} className={`min-w-0 text-label-sm file:me-2 file:h-8 file:rounded-md file:border file:border-solid file:border-border file:bg-background file:px-3 file:text-label-sm file:font-medium ${FOCUS}`} data-picture-add="" />
        </Labelled>
      )}
    </div>
  )
}

// ── the own HTML ─────────────────────────────────────────────────────────────

function OwnHtml({ design, set, clean, problem }: { design: MailDesign; set: SetDesign; clean: CleanHtml | null; problem: string | undefined }) {
  const { t } = useTranslation()
  const id = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const [showsAll, setShowsAll] = useState(false)
  const html = design.html ?? ''
  const taken = clean?.taken ?? []
  const problems = clean?.problems ?? []
  const missing = problems.flatMap((one) => (one.why === 'missing' ? [one.place] : []))
  const toLine = (line: number) => {
    const lines = html.split('\n')
    const from = lines.slice(0, line - 1).reduce((sum, one) => sum + one.length + 1, 0)
    const area = field.current
    if (!area) return
    area.focus()
    area.setSelectionRange(from, from + (lines[line - 1]?.length ?? 0))
    area.scrollTop = Math.max(0, (area.scrollHeight / Math.max(1, lines.length)) * (line - 3))
  }
  const insert = (place: string) => {
    const area = field.current
    const [from, to] = [area?.selectionStart ?? html.length, area?.selectionEnd ?? html.length]
    const words = `{{${place}}}`
    set?.({ html: html.slice(0, from) + words + html.slice(to) })
    requestAnimationFrame(() => {
      area?.focus()
      area?.setSelectionRange(from + words.length, from + words.length)
    })
  }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Labelled id={id} label={t('studio.mailDesigns.own.html')} hint={t('studio.mailDesigns.own.htmlHint')} problem={problem}>
        <textarea ref={field} {...saidOf(id, true, problem)} dir="ltr" rows={14} wrap="off" spellCheck={false} autoCapitalize="off" autoComplete="off" value={html} maxLength={L.html} disabled={!set} onChange={(event) => set?.({ html: event.target.value })} className={`${FIELD} w-full bg-sunken py-2 font-mono text-label-sm leading-5`} data-design-html="" />
      </Labelled>
      {set && (
        <div role="group" aria-label={t('studio.mailDesigns.own.insert')} className="flex min-w-0 flex-wrap gap-1.5" data-design-places="">
          {[...NEEDED_PLACES, ...OPTIONAL_PLACES].map((place) => (
            <button key={place} type="button" title={t(`studio.mailDesigns.own.places.${place}`)} onClick={() => insert(place)} data-insert={place} className={`inline-flex min-h-7 items-center rounded-md border border-border bg-background px-2 font-mono text-label-sm hover:bg-fill-hover max-md:min-h-11 ${FOCUS} ${missing.includes(place as never) ? 'border-destructive text-destructive' : ''}`}>{`{{${place}}}`}</button>
          ))}
        </div>
      )}
      {taken.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1" data-taken={taken.length}>
          <h3 id={`${id}-taken`} className="text-label-sm font-semibold">{t('studio.mailDesigns.own.taken')}</h3>
          <ul role="list" aria-labelledby={`${id}-taken`} className="flex min-w-0 flex-col">
            {(showsAll ? taken : taken.slice(0, FEW)).map(({ line, what, text }, at) => (
              <li key={at} className="flex min-w-0 items-baseline gap-4 border-b border-border py-1.5 text-label-sm last:border-b-0" data-taken-what={what} data-taken-line={line}>
                <button type="button" onClick={() => toLine(line)} className={`${LINK} min-h-6 shrink-0 max-md:min-h-11`}>{t('studio.mailDesigns.own.line', { line: formatNumber(line) })}</button>
                <span className="min-w-0 wrap-anywhere">{t(`studio.mailDesigns.own.what.${what}`)} {text !== '' && <code dir="ltr" className="font-mono text-secondary">{text}</code>}</span>
              </li>
            ))}
          </ul>
          {taken.length > FEW && !showsAll && <button type="button" onClick={() => setShowsAll(true)} className={`${LINK} min-h-8 w-fit`}>{t('studio.mailDesigns.own.allTaken', { count: taken.length, number: formatNumber(taken.length) })}</button>}
        </div>
      )}
      <SaidHere>{clean && (
        <div className="flex min-w-0 flex-col items-start gap-1 text-label-sm" data-places={problems.length === 0 ? 'all' : 'missing'}>
          {problems.length === 0
            ? <span className="rounded-full bg-success-tint px-2.5 py-0.5 font-medium text-success">{t('studio.mailDesigns.own.allThere')}</span>
            : (
              <>
                {missing.length > 0 && <p className="text-destructive wrap-anywhere">{t('studio.mailDesigns.own.missing', { places: placesList(t, missing) })}</p>}
                {problems.map((one, at) => one.why === 'unreadable' && <p key={at} className="text-destructive wrap-anywhere">{t('studio.mailDesigns.own.unreadable', { place: `{{${one.place}}}`, line: formatNumber(one.line) })}</p>)}
              </>
            )}
        </div>
      )}</SaidHere>
    </div>
  )
}

// ── the page in front of ours ────────────────────────────────────────────────

function Front({ front, fronts, set, settingsHref }: { front: string | undefined; fronts: readonly string[]; set: SetDesign; settingsHref: string }) {
  const { t } = useTranslation()
  const id = useId()
  const isGone = front !== undefined && !fronts.includes(front)
  return (
    <Labelled id={id} label={t('studio.mailDesigns.front.label')} hint={t('studio.mailDesigns.front.hint')} {...(isGone && { problem: t('studio.mailDesigns.refused.frontNotAllowed') })}>
      <select {...saidOf(id, true, isGone ? 'gone' : undefined)} value={front ?? ''} disabled={!set} onChange={(event) => set?.({ front: event.target.value || undefined })} className={`${FIELD} h-9 w-full text-label-sm max-md:h-11`} data-design-front="">
        <option value="">{t('studio.mailDesigns.front.none')}</option>
        {[...new Set([...fronts, ...(front === undefined ? [] : [front])])].map((one) => <option key={one} value={one}>{one}</option>)}
      </select>
      <ShellLink href={settingsHref} className={`${LINK} inline-flex min-h-6 w-fit items-center max-md:min-h-11`}>{t('studio.mailDesigns.front.manage')}</ShellLink>
    </Labelled>
  )
}
