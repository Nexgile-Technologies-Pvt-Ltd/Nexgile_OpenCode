/**
 * PRQ-11 (#2325): the template that a team has for its pull requests: where each Git host looks for it, and how the app fills it.
 *
 * Nobody writes here but the function that wrote the description before (`threadPrBody`), so what stands in it is what is known: the thread's
 * report, its work item, the names of the changed files. The headings stay in their order, comments and words to the author ("Please describe …")
 * go, a box is ticked only when it is known to be true, and a field that nobody can fill says "Not known". What else the team wrote stays.
 *
 * Read on 31 December 2026:
 * - GitHub: https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/creating-a-pull-request-template-for-your-repository
 *   and, for the owner's repository `.github`, https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/creating-a-default-community-health-file
 * - GitLab: https://docs.gitlab.com/user/project/description_templates/
 * - Azure DevOps: https://learn.microsoft.com/en-us/azure/devops/repos/git/pull-request-templates
 * - Bitbucket Cloud: https://support.atlassian.com/bitbucket-cloud/kb/pull-request-templates-in-bitbucket-cloud/
 *
 * Pure: `packages/server-core/src/threads/pr-template.ts` reads the files.
 */
import { PREVIEW_SECTION_ROOM, withPreviewLink } from './previews.ts'
import { openedBy, threadPrBody, type RequestHost } from './pull-requests.ts'
import type { ThreadRecord } from './types.ts'
import { workItemPrBodyLine } from './work-items.ts'

export type TemplateHost = 'github' | RequestHost

export interface PrTemplate {
  text: string
  /** The file, or where the host keeps it. */
  from: string
  /** One of several, which the app chose: the description says which. */
  isChosen?: true
}

/** Longer ones are left alone: no host shows a description of that length. */
export const TEMPLATE_MAX_CHARS = 100_000

/** What each host takes as a description, with room for what the app adds later. */
export const DESCRIPTION_ROOM: Readonly<Record<TemplateHost, number>> = { github: 60_000, gitlab: 200_000, azure_devops: 4_000, bitbucket: 32_000 }

// ─── Where it is ───────────────────────────────────────────────────────────

const FOLDERS: Readonly<Record<TemplateHost, readonly string[]>> = {
  github: ['.github/', '', 'docs/'],
  gitlab: ['.gitlab/merge_request_templates/'],
  azure_devops: ['.azuredevops/', '.vsts/', 'docs/', ''],
  bitbucket: ['.bitbucket/'],
}

/** The folders to list: a repository has too many files to list them all. */
export const templateFolders = (host: TemplateHost): readonly string[] => FOLDERS[host].map(f => f.replace(/\/$/, ''))

const isText = (path: string): boolean => /\.(?:md|txt)$/i.test(path)

/** Words of a change, and of the template that is meant for it. */
const CHANGES: ReadonlyArray<readonly [change: RegExp, file: RegExp]> = [
  [/\b(?:hot ?fix(?:es)?)\b/i, /hot[-_ ]?fix/i],
  [/\b(?:fix(?:e[ds])?|bugs?|repairs?|repaired|broken|crash(?:es)?|error)\b/i, /bug|fix|defect/i],
  [/\b(?:docs?|documentation|readme|guide)\b/i, /doc/i],
  [/\b(?:refactor(?:s|ing)?|clean ?up|simplify|rename)\b/i, /refactor|clean/i],
  [/\b(?:bump|upgrade|dependenc(?:y|ies))\b/i, /dep|bump|upgrade/i],
  [/\b(?:add(?:s|ed)?|new|feature|support)\b/i, /feat|enhance/i],
]
/** A template for one kind of change, which no other change takes. */
const IS_SPECIAL = /release|security|hot[-_ ]?fix|dep(?:s|endenc)|revert|doc|translat/i
const IS_GENERAL = /^(?:default|general|standard|common|pull[-_ ]?request|merge[-_ ]?request|pr|mr|template)(?:[-_ ]?template)?$/i

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '')

/** Of several templates the one for this change: by a word of its title, else the one for all, else the first that is for nothing special. */
function fitting(paths: readonly string[], title: string): string | undefined {
  const sorted = [...paths].sort((a, b) => (a < b ? -1 : 1))
  const general = sorted.find(p => IS_GENERAL.test(nameOf(p)))
  for (const [change, file] of CHANGES) if (change.test(title)) {
    const found = sorted.find(p => file.test(nameOf(p)))
    if (found) return found
  }
  return general ?? sorted.find(p => !IS_SPECIAL.test(nameOf(p)))
}

export interface FoundTemplate {
  path: string
  isChosen: boolean
}

/**
 * The template among the files of a repository, or undefined. Names are compared as the hosts do, in whatever letters. `target` is the branch
 * that the change goes into (Azure DevOps has templates for single branches), `title` the change's.
 */
export function templatePath(paths: readonly string[], host: TemplateHost, { target = '', title = '' }: { target?: string; title?: string } = {}): FoundTemplate | undefined {
  const files = paths.filter(isText)
  const at = (path: string): string | undefined => files.find(f => f.toLowerCase() === path.toLowerCase())
  const either = (path: string): string | undefined => at(`${path}.md`) ?? at(`${path}.txt`)
  const only = (path: string): FoundTemplate => ({ path, isChosen: false })
  const one = (all: readonly string[]): FoundTemplate | undefined => {
    const path = fitting(all, title)
    return path === undefined ? undefined : { path, isChosen: all.length > 1 }
  }
  const under = (folder: string): string[] => files.filter(f => f.toLowerCase().startsWith(folder.toLowerCase()) && !f.slice(folder.length).includes('/'))
  if (host === 'gitlab') {
    const all = FOLDERS.gitlab.flatMap(under).filter(f => /\.md$/i.test(f))
    const standard = all.find(f => /^default$/i.test(nameOf(f)))
    return standard ? only(standard) : one(all)
  }
  if (host === 'azure_devops') {
    // `release/october.md` is for `release/october` and what is under it, the nearest first
    const parts = target.split('/').filter(Boolean).slice(0, 10)
    for (let n = parts.length; n > 0; n--) for (const folder of FOLDERS.azure_devops) {
      const found = either(`${folder}pull_request_template/branches/${parts.slice(0, n).join('/')}`)
      if (found) return only(found)
    }
  }
  for (const folder of FOLDERS[host]) {
    const found = either(`${folder}pull_request_template`)
    if (found) return only(found)
  }
  if (host === 'bitbucket') return undefined
  for (const folder of FOLDERS[host]) {
    const found = one(under(`${folder}pull_request_template/`))
    if (found) return found
  }
  return undefined
}

// ─── How it is read ────────────────────────────────────────────────────────

type Kind = 'summary' | 'did' | 'tests' | 'item' | 'open' | 'none'

/** What a heading or a field asks for, by words of seven languages without their accents. The first that fits counts. */
const KINDS: ReadonlyArray<readonly [Kind, RegExp]> = [
  // never filled: whatever it wants, it stands in no report
  ['none', /\b(?:passwords?|passworte?r?|passwort|mot de passe|contrasenas?|senhas?|wachtwoord|secrets?|tokens?|api ?keys?|credentials?|zugangsdaten|screen ?shots?|screen ?casts?|screen ?recordings?|videos?|bildschirm\w*|captures? d ?ecran|capturas?|schermat\w*|schermafbeelding\w*|breaking|incompatib\w*|type of changes?|art der anderung|type de changement|tipo de cambio|check ?list\w*|checkliste)\b/],
  ['tests', /\b(?:tests?|tested|testing|test ?plan|verif\w*|qa|validat\w*|getestet|prufung\w*|gepruft|essais?|teste[esr]?|pruebas?|probado|collaud\w*|testato|testes|testado|getest)\b/],
  ['item', /\b(?:issues?|tickets?|related|relates|linked|links?|closes|fixes|resolves|references?|jira|story|stories|work ?items?|vorgang|vorgange|aufgaben?|verknupf\w*|liee?s?|taches?|incidencias?|relacionad\w*|tareas?|collegat\w*|segnalazion\w*|gerelateerd\w*)\b/],
  ['open', /\b(?:open (?:points?|questions?|topics?|ends?)|notes?|risks?|limitations?|known|follow ?ups?|to ?dos?|caveats?|questions?|concerns?|assumptions?|reviewers?|hinweise?|risik\w*|offene?|fragen|annahmen|remarques?|risques?|hypotheses|notas?|riesgos?|rischi\w*|riscos?|opmerking\w*|risico\w*)\b/],
  ['did', /\b(?:changes?|changed|change ?log|details?|implementation|solution|approach|how|anderung(?:en)?|umsetzung|losung|wie|changements?|modifications?|comment|cambios?|solucion|como|modifiche|soluzione|alteracoes|mudancas|solucao|wijzigingen|oplossing)\b/],
  ['summary', /\b(?:summary|description|overview|what|why|purpose|about|context|motivation|goals?|reasons?|background|intent|problem|proposed|introduction|abstract|beschreibung|zusammenfassung|uberblick|zweck|warum|was|hintergrund|ziel|resume|objectif|pourquoi|quoi|contexte|probleme|resumen|descripcion|proposito|motivo|por que|objetivo|contexto|descrizione|riepilogo|scopo|perche|contesto|resumo|descricao|samenvatting|beschrijving|waarom|wat|doel)\b/],
]

const plain = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/<[^<>]*>/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase()
const kindOf = (label: string): Kind | undefined => {
  const words = plain(label)
  return KINDS.find(([, re]) => re.test(words))?.[0]
}

const NOT_KNOWN: ReadonlyArray<readonly [text: string, words: RegExp]> = [
  ['Not known', /\b(?:the|and|please|changes?|description|what|why|summary|this|have|been|with|your)\b/g],
  ['Nicht bekannt', /\b(?:der|die|das|und|bitte|wurden?|nicht|beschreibung|anderungen|was|warum|ist|fur|mit)\b/g],
  ['Non connu', /\b(?:le|la|les|des|et|veuillez|pourquoi|changements?|est|une?|avec|cette|sont)\b/g],
  ['No se sabe', /\b(?:el|los|las|y|por favor|cambios?|descripcion|del|una|con|este|son)\b/g],
  ['Non noto', /\b(?:il|gli|di|descrizione|modifiche|perche|questa|sono|della|con|per)\b/g],
  ['Não se sabe', /\b(?:o|os|descricao|alteracoes|mudancas|foi|uma|com|esta|sao|voce|nao)\b/g],
  ['Niet bekend', /\b(?:het|een|en|beschrijving|wijzigingen|waarom|wat|zijn|met|voor|deze)\b/g],
]

/** "Not known" in the language of the template. */
function notKnownIn(template: string): string {
  const words = plain(template)
  return NOT_KNOWN.map(([text, re]) => ({ text, n: words.match(re)?.length ?? 0 })).reduce((a, b) => (b.n > a.n ? b : a)).text
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** Which lines stand in a block of code, its fences included. */
function inCode(lines: readonly string[]): boolean[] {
  let fence: string | null = null
  return lines.map((line) => {
    const mark = FENCE.exec(line)?.[1]
    if (fence !== null) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && /^\s*[`~]+\s*$/.test(line)) fence = null
      return true
    }
    if (mark) fence = mark
    return mark !== undefined
  })
}

/** A template without what it says to the host alone: the lines between `---` at its top, and its comments. */
const layoutOf = (template: string): string => withoutComments(template.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, ''))

function withoutComments(text: string): string {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const code = inCode(lines)
  const out: string[] = []
  let open = false
  lines.forEach((line, i) => {
    if (code[i] && !open) return void out.push(line)
    let rest = line
    let kept = ''
    let had = open
    while (rest !== '') {
      if (open) {
        const end = rest.indexOf('-->')
        if (end < 0) break
        rest = rest.slice(end + 3)
        open = false
      } else {
        const start = rest.indexOf('<!--')
        if (start < 0) {
          kept += rest
          break
        }
        had = true
        kept += rest.slice(0, start)
        rest = rest.slice(start + 4)
        open = true
      }
    }
    // a line that was only a comment leaves no empty one behind
    if (!had || kept.trim() !== '') out.push(kept.trimEnd())
  })
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

interface Section {
  /** The lines of its heading as they stand; none before the first. */
  heading: string[]
  label: string
  level: number
  lines: string[]
}

const ATX = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/
const HTML_HEADING = /^\s*<h([1-6])\b[^>]*>(.*?)<\/h\1>\s*$/i
const BOLD_LINE = /^\s*(?:\*\*|__)([^*_]+?):?(?:\*\*|__):?\s*$/
const LIST = /^\s*(?:[-*+]|\d+[.)])(?:\s+|$)/
const TABLE = /^\s*\|.*\|\s*$/

/** The template or a description by its headings; a line that is only bold is one too, under every real one. */
function sectionsOf(text: string): Section[] {
  const lines = text.split('\n')
  const code = inCode(lines)
  const sections: Section[] = [{ heading: [], label: '', level: 0, lines: [] }]
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const last = sections.at(-1)!
    if (code[i]) {
      last.lines.push(line)
      continue
    }
    const next = lines[i + 1] ?? ''
    const [atx, html, bold] = [ATX.exec(line), HTML_HEADING.exec(line), BOLD_LINE.exec(line)]
    const isUnderlined = !atx && line.trim() !== '' && !LIST.test(line) && !TABLE.test(line) && (last.lines.at(-1) ?? '').trim() === '' && /^ {0,3}(?:=+|-{2,})\s*$/.test(next)
    if (atx || html || isUnderlined) {
      sections.push({ heading: isUnderlined ? [line, next] : [line], label: atx ? atx[2] ?? '' : html ? html[2]! : line, level: atx ? atx[1]!.length : html ? Number(html[1]) : next.trim().startsWith('=') ? 1 : 2, lines: [] })
      if (isUnderlined) i++
    } else if (bold && !/:/.test(line)) sections.push({ heading: [line], label: bold[1]!, level: 7, lines: [] })
    else last.lines.push(line)
  }
  return sections
}

/** The headings of a text, as they are compared. */
const headingsOf = (text: string): string[] => sectionsOf(text).slice(1).map(s => plain(s.label)).filter(Boolean)

/** Whether a description has the template's headings, in their order. */
export function followsTemplate(body: string, template: string): boolean {
  const wanted = headingsOf(layoutOf(template))
  const has = headingsOf(withoutComments(body))
  if (wanted.length === 0) {
    // one without headings: its boxes and lines are there
    const lines = layoutOf(template).split('\n').map(plain).filter(l => l.length > 3)
    const text = plain(body)
    return lines.length === 0 || lines.filter(l => text.includes(l)).length * 2 >= lines.length
  }
  let i = 0
  for (const heading of has) if (heading === wanted[i]) i++
  return i === wanted.length
}

// ─── How it is filled ──────────────────────────────────────────────────────

/** What is known of a change. Each text is Markdown, and stands once. */
export interface PrFacts {
  summary?: string
  did?: string
  tests?: string
  /** What was assumed or could not be done. */
  open?: string
  /** The line that ties the request to its work item: it always stays. */
  item?: string
  /** The last line, which says who opened it: it always stays. */
  opened?: string
  /** What was checked and holds, for the boxes that say the same. */
  met?: readonly string[]
  /** The changed files. */
  files?: readonly string[]
  sourceBranch?: string
  targetBranch?: string
  /** The messages of its commits, the oldest first. */
  commits?: readonly string[]
}

/** Words to the author, without accents: what they ask for takes their place. */
const TO_THE_AUTHOR = /^(?:please|kindly|describe|explain|provide|add|list|include|insert|write|give|tell|state|mention|link to|enter|fill|paste|attach|outline|detail|summari[sz]e|briefly|a (?:clear|short|brief|concise|quick)|delete|remove|replace|if (?:there|you|this|it|applicable|any|needed)|optional|e g|for example|what|why|how|which|does|is (?:this|there|it)|are (?:there|you)|did you|have you|bitte|beschreib\w*|erklare?n?|nenne|gib|fuge?n?|was|warum|wie|welche[rs]?|eine? kurze?|kurze|falls|hier|veuillez|merci de|decri\w*|expliqu\w*|ajoute\w*|indique\w*|listez|quel\w*|pourquoi|comment|qu est|s il y a|por favor|describ\w*|explique|explica|anad\w*|agreg\w*|que|por que|como|cuales|si hay|descriv\w*|spieg\w*|aggiung\w*|inseri\w*|indica\w*|elenc\w*|cosa|perche|descrev\w*|adicion\w*|inclua|liste|o que|quais|se houver|beschrijf|leg uit|voeg|geef|vermeld|wat|waarom|hoe|indien)\b/
const PLACEHOLDER = /^(?:<[^>]*>|\[[^\]]*\](?!\()|\([^)]*\)|\.{2,}|…|_{2,}|-+|x{2,}|t\.?b\.?d\.?|to ?do|n\/?a|none|tbd)\.?$/i
/** "Fixes #(issue)", "Closes #123": a place for a number. */
const NUMBER_PLACE = /^(?:(?:fix(?:es)?|clos(?:es?|ing)|resolves?|relates to|related to|refs?|references?|part of|see|issue|ticket|jira)\b[\s:]*)?(?:#?\s*(?:<[^>]*>|\([^)]*\)|\[[^\]]*\]|_+|x+|n+|0+|1234?5?|issue(?:[ _-]?(?:number|id|nr))?)?|[A-Z]{2,10}-(?:x+|n+|0+|1234?5?))\s*\.?$/i

const bare = (line: string): string => line.replace(LIST, '').replace(/^\s*>\s?/, '').trim().replace(/^([*_]{1,3})(.*)\1$/s, '$2').trim()

/** A paragraph that only tells the author what to write there. */
function isForAuthor(lines: readonly string[]): boolean {
  const text = bare(lines.join('\n'))
  if (text === '' || PLACEHOLDER.test(text) || NUMBER_PLACE.test(text)) return true
  // a link or a mention is something that the team wants there
  if (/\]\(|https?:\/\/|(?:^|\s)@\w/.test(text)) return false
  return TO_THE_AUTHOR.test(plain(text)) || /[?？]\s*$/.test(text)
}

const BOX = /^(\s*(?:[-*+]|\d+[.)])\s+)\[[ xX]\](\s.*|$)/
const FIELD = /^(\s*(?:(?:[-*+]|\d+[.)])\s+)?(?:\*\*|__)?)([^:|*_`]{2,60})(:(?:\*\*|__)?|(?:\*\*|__):)\s*(.*)$/

const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|spec|e2e)\/|[._-](?:test|spec|e2e)\.[a-z]+$|(?:Test|Tests|Spec|IT)\.(?:java|kt|cs|scala|groovy)$|_test\.(?:go|py|rb)$|(?:^|\/)test_[^/]+\.py$/i
const DOC_FILE = /(?:^|\/)docs?\/|\.(?:md|mdx|rst|adoc)$/i

/** Whether a box says something that is known to be true. All others are a person's to tick. */
function isTrue(text: string, facts: PrFacts): boolean {
  const words = plain(text)
  if (words === '') return false
  if ((facts.met ?? []).some(line => plain(line) === words)) return true
  // "I have added tests", and nothing about how they went
  const says = (what: RegExp): boolean => /\b(?:add(?:ed|s)?|updat(?:ed?|es)|wrote|written|includ(?:ed?|es)|chang(?:ed?|es)|hinzugefugt|erganzt|aktualisiert|ajoutes?|mis a jour|anadid[ao]s?|actualizad[ao]s?)\b/.test(words) && what.test(words) && !/\b(?:pass(?:es|ed|ing)?|green|locally|all|run|ran|necessary|needed|required|if|or|and|not|no|manual\w*|und|oder|et|ou|y|o)\b/.test(words)
  const files = facts.files ?? []
  return (says(/\btests?\b/) && files.some(f => TEST_FILE.test(f))) || (says(/\b(?:docs?|documentation|dokumentation|documentacion|readme)\b/) && files.some(f => DOC_FILE.test(f)))
}

/** In a host's description a line of ours is only text: it hides nothing after it, and on GitLab it gives no order. */
const asText = (text: string, host: TemplateHost): string => {
  const shown = text.trim().replace(/<!--/g, '&lt;!--')
  return host === 'gitlab' ? shown.replace(/^(\s*)\/(?=[a-z_]+\b)/gim, '$1\\/') : shown
}

/** GitLab's quick actions that a template may give: they describe the request. None that merges, approves or closes it. */
const HARMLESS_ACTIONS = /^\s*\/(?:labels?|relabel|assign|reassign|assign_reviewer|reviewer|request_review|milestone|draft|due|estimate|weight|epic|iteration|cc)\b/i

function gitlabWords(text: string, facts: PrFacts): string {
  const commits = facts.commits ?? []
  const long = commits.find(c => c.trim().includes('\n'))
  const values: Record<string, string | undefined> = {
    source_branch: facts.sourceBranch, target_branch: facts.targetBranch, first_commit: commits[0]?.trim(),
    first_multiline_commit: (long ?? commits[0])?.trim(), first_multiline_commit_description: long?.trim().split('\n').slice(1).join('\n').trim(),
    all_commits: commits.map(c => `* ${c.trim().split('\n').join('\n  ')}`).join('\n'),
  }
  return text
    .replace(/%\{([a-z_]+)\}/g, (_, name: string) => asText(values[name] ?? '', 'gitlab'))
    .split('\n').filter((line, i, all) => !/^\s*\/[a-z_]+\b/i.test(line) || HARMLESS_ACTIONS.test(line) || inCode(all)[i]).join('\n')
}

const inOneLine = (text: string): string => {
  const line = text.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '').replace(/\s+/g, ' ').trim()
  return line.length > 300 ? `${line.slice(0, 299).replace(/[\uD800-\uDBFF]$/, '')}…` : line
}

/** A template that says nothing once its comments are gone. */
export const isEmptyTemplate = (template: string): boolean => layoutOf(template) === ''

const CUT = '… (cut short)'

/**
 * The description by the team's template, at most `max` characters. The line of the work item and the last line always stay; what is too long is
 * cut before them. Undefined for a template that is empty or too large: the description is then as it is without one.
 */
export function fillTemplate(template: string, facts: PrFacts, host: TemplateHost, max = 60_000): string | undefined {
  if (template.length > TEMPLATE_MAX_CHARS) return undefined
  const text = layoutOf(template)
  if (text === '') return undefined
  const own: Record<Exclude<Kind, 'none'>, string> = { summary: '', did: '', tests: '', item: '', open: '' }
  for (const kind of ['summary', 'did', 'tests', 'item', 'open'] as const) own[kind] = asText(facts[kind] ?? '', host)
  if (own.did === own.summary) own.did = ''
  const full = filled(host === 'gitlab' ? gitlabWords(text, facts) : text, own, facts)
  const { body, isItemPlaced } = full
  const end = [isItemPlaced ? '' : own.item, facts.opened ?? ''].filter(Boolean).join('\n\n')
  const whole = [body, end].filter(Boolean).join('\n\n')
  if (whole.length <= max) return whole
  // too long: the item goes to the end, where nothing is cut
  const last = [own.item, facts.opened ?? ''].filter(Boolean).join('\n\n')
  const room = max - last.length - CUT.length - 4
  if (room < 200) return undefined
  const shorter = { ...own, did: '', open: '', tests: own.tests.slice(0, 600), summary: own.summary.length > 800 ? `${own.summary.slice(0, 800).trimEnd()}…` : own.summary }
  const small = filled(host === 'gitlab' ? gitlabWords(text, facts) : text, shorter, facts)
  const smallWhole = [small.body, small.isItemPlaced ? '' : own.item, facts.opened ?? ''].filter(Boolean).join('\n\n')
  if (smallWhole.length <= max) return smallWhole
  const line = small.body.lastIndexOf('\n', room)
  return [small.body.slice(0, line > room / 2 ? line : room).replace(/[\uD800-\uDBFF]$/, '').trimEnd(), CUT, last].filter(Boolean).join('\n\n')
}

function filled(text: string, own: Record<Exclude<Kind, 'none'>, string>, facts: PrFacts): { body: string; isItemPlaced: boolean } {
  const unknown = notKnownIn(text)
  const sections = sectionsOf(text)
  const kinds = sections.map(s => (s.heading.length > 0 ? kindOf(s.label) : undefined))
  /** A heading with nothing of its own over smaller ones. */
  const isTitle = (i: number): boolean => (sections[i + 1]?.level ?? 0) > sections[i]!.level && sections[i]!.lines.every(l => l.trim() === '')
  /** Such a one whose fact, if there is one for it, belongs under one of the smaller ones. */
  const isGroup = (i: number): boolean => {
    if (!isTitle(i)) return false
    if (!kinds[i] || kinds[i] === 'none') return true
    for (let j = i + 1; (sections[j]?.level ?? 0) > sections[i]!.level; j++) if (kinds[j] === kinds[i]) return true
    return false
  }
  const has = (kind: Kind): boolean => kinds.some((k, i) => k === kind && !isGroup(i))
  const left: Partial<Record<Kind, string>> = { ...own }
  // what has no heading of its own stands with what is nearest to it
  if (!has('did')) {
    left.summary = [own.summary, own.did].filter(Boolean).join('\n\n')
    left.did = ''
  }
  if (!has('summary') && has('did')) {
    left.did = [own.summary, own.did].filter(Boolean).join('\n\n')
    left.summary = ''
  }
  let isItemPlaced = false
  const take = (kind: Kind | undefined): string => {
    if (!kind || kind === 'none') return ''
    const fact = left[kind] ?? ''
    if (kind === 'item' && fact) isItemPlaced = true
    left[kind] = ''
    return fact
  }
  const written = sections.map((section, i): string => {
    if (section.heading.length > 0 && isGroup(i)) return section.heading.join('\n')
    const fact = take(kinds[i])
    const given = new Set<Kind | undefined>([kinds[i], undefined, 'none'])
    // a field gets the short of what the headings have in full, once in each part
    const valueOf = (label: string): string => {
      const kind = kindOf(label)
      if (given.has(kind)) return unknown
      given.add(kind)
      const text = inOneLine(own[kind as Exclude<Kind, 'none'>])
      if (kind === 'item' && text) isItemPlaced = true
      return text || unknown
    }
    const rest = linesOf(section.lines, valueOf, facts, unknown)
    const body = [fact, rest].filter(Boolean).join('\n\n')
    if (section.heading.length === 0) return body
    return [section.heading.join('\n'), body || (isTitle(i) ? '' : unknown)].filter(Boolean).join('\n\n')
  })
  // what came of it stands first when no heading asks for it; tests and open points only where the team wants them
  return { body: [left.summary, ...written].filter(Boolean).join('\n\n'), isItemPlaced }
}

const indentOf = (line: string): number => /^\s*/.exec(line)![0].length

/** Whether a line that ends with a colon speaks of what comes next: a list, a table, code. */
const isIntroduction = (line: string, next: string | undefined): boolean =>
  next !== undefined && (TABLE.test(next) || FENCE.test(next) || (LIST.test(next) && (!LIST.test(line) || indentOf(next) > indentOf(line))))

/** The lines under a heading: words to the author go, boxes, fields and tables are filled, everything else stays. */
function linesOf(lines: readonly string[], valueOf: (label: string) => string, facts: PrFacts, unknown: string): string {
  const code = inCode(lines)
  const out: string[] = []
  /** The next line with something in it. */
  const next = (at: number): string | undefined => {
    let j = at + 1
    while (j < lines.length && lines[j]!.trim() === '') j++
    return lines[j]
  }
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (code[i]) {
      out.push(line)
      i++
      continue
    }
    if (line.trim() === '') {
      if (out.length > 0 && out.at(-1) !== '') out.push('')
      i++
      continue
    }
    const box = BOX.exec(line)
    if (box) {
      out.push(`${box[1]}[${isTrue(box[2]!, facts) ? 'x' : ' '}]${box[2]}`)
      i++
      continue
    }
    if (TABLE.test(line)) {
      const start = i
      while (i < lines.length && TABLE.test(lines[i]!)) i++
      lines.slice(start, i).forEach((row, r) => out.push(r < 2 ? row : tableRow(row, valueOf, unknown)))
      continue
    }
    const field = FIELD.exec(line)
    if (field && (bare(field[4]!) === '' || PLACEHOLDER.test(bare(field[4]!)) || NUMBER_PLACE.test(bare(field[4]!))) && !(field[4]!.trim() === '' && isIntroduction(line, next(i)))) {
      out.push(`${field[1]}${field[2]}${field[3]} ${valueOf(field[2]!)}`)
      i++
      continue
    }
    // a paragraph, or one entry of a list
    const start = i
    i++
    if (LIST.test(line)) while (i < lines.length && lines[i]!.trim() !== '' && /^\s{2,}/.test(lines[i]!) && !LIST.test(lines[i]!)) i++
    else while (i < lines.length && lines[i]!.trim() !== '' && !LIST.test(lines[i]!) && !TABLE.test(lines[i]!) && !code[i] && !FIELD.test(lines[i]!)) i++
    const part = lines.slice(start, i)
    // a rule between two parts is no word to anybody
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line) || !isForAuthor(part)) out.push(...part)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

function tableRow(row: string, valueOf: (label: string) => string, unknown: string): string {
  const cells = row.trim().slice(1, -1).split(/(?<!\\)\|/)
  if (!cells.some(c => bare(c) === '' || PLACEHOLDER.test(bare(c)))) return row
  const label = cells[0]!.trim()
  let isGiven = false
  return `|${cells.map((cell, i) => {
    if (bare(cell) !== '' && !PLACEHOLDER.test(bare(cell))) return cell
    if (i === 0 || label === '' || isGiven) return ` ${unknown} `
    isGiven = true
    return ` ${valueOf(label).replace(/(?<!\\)\|/g, '\\|')} `
  }).join('|')}|`
}

/**
 * A description that somebody else wrote, such as a thread with its Git host's own command, by the template: as it is when it has the template's
 * headings in their order, else its parts stand where the template wants them. `facts` has what it does not say.
 */
export function underTemplate(body: string, template: string, facts: PrFacts, host: TemplateHost, max = 60_000): string {
  if (isEmptyTemplate(template) || followsTemplate(body, template)) return body
  const { first, written, last } = withoutMarked(body)
  const kept = [...first, ...last].reduce((n, part) => n + part.length + 2, 0)
  const text = put(written, template, facts, host, max - kept)
  return text === undefined ? body : [...first, text, ...last].join('\n\n')
}

/** What the app keeps up to date between its marks (`<!-- nexgile… -->`) stays as it is, before or after the rest. */
function withoutMarked(body: string): { first: string[]; written: string; last: string[] } {
  const first: string[] = []
  const last: string[] = []
  const endless = new Set<string>()
  let written = ''
  let from = 0
  for (let at = body.indexOf('<!-- nexgile'); at >= 0; at = body.indexOf('<!-- nexgile', from)) {
    const name = /^<!-- (nexgile[\w:-]{0,60}) -->/.exec(body.slice(at, at + 80))?.[1]
    const end = name && !endless.has(name) ? body.indexOf(`<!-- /${name} -->`, at) : -1
    if (name && end < 0) endless.add(name)
    // a mark without an end is for its own line
    const start = end < 0 ? Math.max(from, body.lastIndexOf('\n', at) + 1) : at
    const line = body.indexOf('\n', at)
    const until = end < 0 ? (line < 0 ? body.length : line) : end + `<!-- /${name} -->`.length
    written += body.slice(from, start)
    ;(written.trim() === '' ? first : last).push(body.slice(start, until))
    from = until
  }
  return { first, written: written + body.slice(from), last }
}

function put(body: string, template: string, facts: PrFacts, host: TemplateHost, max: number): string | undefined {
  const found: Record<Exclude<Kind, 'none'>, string[]> = { summary: [], did: [], tests: [], item: [], open: [] }
  const places = new Set<Kind | undefined>(['summary', 'did', 'item', ...sectionsOf(layoutOf(template)).slice(1).map(s => kindOf(s.label))])
  for (const section of sectionsOf(withoutComments(body))) {
    const text = section.lines.join('\n').trim()
    const kind = section.heading.length > 0 ? kindOf(section.label) : 'summary'
    // nothing that was written is lost: what the template has no place for stands with what was done, under its own words
    if (kind && kind !== 'none' && places.has(kind)) {
      if (text) found[kind].push(text)
    } else if (section.label || text) found.did.push([section.label ? `**${bare(section.label)}**` : '', text].filter(Boolean).join('\n\n'))
  }
  const said = (kind: Exclude<Kind, 'none'>): string | undefined => found[kind].join('\n\n') || undefined
  // the line of the work item stays, wherever its author put it
  const item = facts.item && !body.includes(facts.item) ? facts.item : undefined
  const opened = facts.opened && !body.includes(facts.opened) ? facts.opened : undefined
  const { item: _item, opened: _opened, ...known } = facts
  return fillTemplate(template, {
    ...known,
    summary: said('summary') ?? facts.summary, did: said('did'), tests: said('tests') ?? facts.tests, open: said('open') ?? facts.open,
    ...(said('item') || item ? { item: [said('item'), item].filter(Boolean).join('\n\n') } : {}), ...(opened ? { opened } : {}),
  }, host, max)
}

// ─── What is known of a thread ─────────────────────────────────────────────

/** What Git knows of the change, and nobody has to say. */
export type GitFacts = Pick<PrFacts, 'files' | 'commits' | 'sourceBranch' | 'targetBranch'>

type ThreadFacts = Pick<ThreadRecord, 'title' | 'lastReport'> & Partial<Pick<ThreadRecord, 'workItem' | 'verification' | 'preview'>>

/** The report of a thread as the parts of a description. What its own check found to be wrong counts as not done. */
export function threadPrFacts(thread: ThreadFacts, git: GitFacts = {}): PrFacts {
  const report = thread.lastReport?.report
  const lines = report?.doneWhen ?? []
  const isHeld = thread.verification?.state !== 'failed'
  const line = (text: string): string => `- ${text.replace(/\s+/g, ' ').trim()}`
  return {
    ...git,
    summary: report?.summary.trim(),
    did: report?.did.trim(),
    tests: lines.map(({ line: what, met, how }) => line(`${met ? '' : 'Not done: '}${what}${how.trim() ? `: ${how}` : ''}`)).join('\n'),
    open: [...(report?.assumed ?? []).map(a => line(`Assumed: ${a}`)), ...(report?.couldNotReach ?? []).map(c => line(`Not reached: ${c}`))].join('\n'),
    ...(thread.workItem ? { item: workItemPrBodyLine(thread.workItem) } : {}),
    opened: openedBy(thread.title),
    met: isHeld ? lines.filter(l => l.met).map(l => l.line) : [],
  }
}

/** The template of a repository as it was looked for: found, not there, or there and of no use (`why` says it in a sentence). */
export type AskedTemplate = { template?: PrTemplate; why?: undefined } | { template?: undefined; why: string }

/** The line that names the template of several that was taken. */
export const chosenLine = (template: PrTemplate): string => `Template: \`${template.from.replace(/`/g, "'")}\``

/**
 * The description that the app writes for a thread: by the team's template, else its own (`threadPrBody`) with the reason when there is one. Its last lines
 * say where the thread's app is seen running, when it is shared (SHW-2).
 */
export function threadPrDescription(thread: ThreadFacts, { template, why }: AskedTemplate, git: GitFacts, host: TemplateHost): string {
  const room = DESCRIPTION_ROOM[host]
  const withApp = (text: string): string => (thread.preview ? withPreviewLink(text, thread.preview, undefined, room) : text)
  const own = threadPrBody(thread)
  if (why) return withApp(`${own}\n\n${why}`)
  if (!template) return withApp(own)
  const facts = threadPrFacts(thread, git)
  const text = fillTemplate(template.text, { ...facts, opened: [template.isChosen ? chosenLine(template) : '', facts.opened].filter(Boolean).join('\n\n') }, host, room - (thread.preview ? PREVIEW_SECTION_ROOM : 0))
  return withApp(text ?? own)
}

// ─── On the card ───────────────────────────────────────────────────────────

/** More than a person reads on a card; the whole text stands at the host. */
export const SHOWN_TEXT_CHARS = 30_000

/** What a person is shown of a pull request's description on its card. */
export interface ShownPrText {
  /** Markdown, as the host has it now; empty when it says nothing. */
  text: string
  /** The rest is at the host. */
  isCut?: true
  /** Where the team's template is that the text follows. */
  template?: string
}

/** The start of a description, up to a whole line, and whether it follows the template. */
export function shownPrText(body: string, template?: PrTemplate): ShownPrText {
  const text = withoutComments(body).replace(/\n{3,}/g, '\n\n').trim()
  const isCut = text.length > SHOWN_TEXT_CHARS
  const end = isCut ? text.lastIndexOf('\n', SHOWN_TEXT_CHARS) : -1
  const follows = !!template && !isEmptyTemplate(template.text) && text !== '' && followsTemplate(body, template.text)
  return { text: isCut ? text.slice(0, end > 0 ? end : SHOWN_TEXT_CHARS) : text, ...(isCut ? { isCut } : {}), ...(follows ? { template: template.from } : {}) }
}
