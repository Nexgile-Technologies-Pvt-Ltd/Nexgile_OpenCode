/**
 * The name of a company or a person, cut into what says who it is and what does not. "Nordwerk Handels GmbH & Co. KG" is the words "nordwerk" and "handels" and the form "gmbh kg";
 * "Herr Dr. Müller, Hans jun." is the words "mueller" and "hans" and the sign "younger". Germany, France, the United Kingdom, Poland and the United States, and the forms
 * that come from their neighbours. Pure.
 */
import { even, type Word, wordOf } from './letters.ts'

/**
 * The forms of companies, as they are written without dots and accents. Two forms with another name here are two companies, even when all else agrees: a German group often has
 * a GmbH and an AG with one name in one house. What the law treats as one form has one name (a SASU is a SAS with one owner).
 */
const FORMS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['gmbh kg', ['gmbh co kg', 'g m b h co kg', 'gmbh co', 'gmbh kg', 'gmbh co ohg', 'mbh co kg', 'ug co kg', 'ug haftungsbeschraenkt co kg']],
  ['gmbh kgaa', ['gmbh co kgaa', 'ag co kgaa', 'se co kgaa']],
  ['ag kg', ['ag co kg', 'se co kg', 'ag co ohg']],
  ['gmbh', ['gmbh', 'g m b h', 'mbh', 'm b h', 'ggmbh', 'gesmbh', 'ges m b h', 'ges mbh', 'gesellschaft mit beschraenkter haftung', 'mit beschraenkter haftung', 'gesellschaft mbh']],
  ['ug', ['ug', 'ug haftungsbeschraenkt', 'unternehmergesellschaft', 'unternehmergesellschaft haftungsbeschraenkt']],
  ['ag', ['ag', 'aktiengesellschaft']],
  ['kgaa', ['kgaa', 'kommanditgesellschaft auf aktien']],
  ['kg', ['kg', 'kommanditgesellschaft']],
  ['ohg', ['ohg', 'offene handelsgesellschaft']],
  ['gbr', ['gbr', 'gesellschaft buergerlichen rechts']],
  ['ek', ['ek', 'e k', 'e kfm', 'e kfr', 'ekfm', 'ekfr', 'eingetragener kaufmann', 'eingetragene kauffrau']],
  ['ev', ['ev', 'e v', 'eingetragener verein']],
  ['eg', ['eg', 'e g', 'eingetragene genossenschaft']],
  ['se', ['se', 'societas europaea']],
  ['sarl', ['sarl', 'eurl', 's a r l', 'societe a responsabilite limitee']],
  ['sas', ['sas', 'sasu', 's a s', 'societe par actions simplifiee', 'selas']],
  ['sci', ['sci', 'societe civile immobiliere']],
  ['snc', ['snc', 'societe en nom collectif']],
  ['sa', ['sa', 's a', 'societe anonyme', 'spolka akcyjna']],
  ['ltd', ['ltd', 'limited', 'private limited company', 'co ltd', 'company limited', 'pty ltd', 'pte ltd', 'pvt ltd', 'private limited']],
  ['plc', ['plc', 'p l c', 'public limited company']],
  ['llp', ['llp', 'l l p', 'limited liability partnership']],
  ['lp', ['lp', 'l p', 'limited partnership']],
  ['cic', ['cic', 'community interest company']],
  ['llc', ['llc', 'l l c', 'limited liability company', 'limited liability co', 'pllc']],
  ['inc', ['inc', 'incorporated', 'co inc']],
  ['corp', ['corp', 'corporation']],
  ['zoo kg', ['sp z oo sp k', 'sp z o o sp k', 'sp z oo spolka komandytowa', 'spolka z ograniczona odpowiedzialnoscia sp k', 'spolka z ograniczona odpowiedzialnoscia spolka komandytowa', 'sp z oo s k']],
  ['zoo', ['sp z oo', 'sp z o o', 'spzoo', 'sp zoo', 'spolka z oo', 'spolka z o o', 'spolka z ograniczona odpowiedzialnoscia', 'z oo']],
  ['sp j', ['sp j', 'spj', 'spolka jawna']],
  ['sp k', ['sp k', 'spk', 'spolka komandytowa']],
  ['sp c', ['s c', 'sc', 'spolka cywilna']],
  ['psa', ['psa', 'prosta spolka akcyjna', 'p s a']],
  ['srl', ['srl', 's r l']],
  ['spa', ['spa', 's p a']],
  ['sl', ['sl', 's l', 'sociedad limitada']],
  ['bv', ['bv', 'b v', 'bvba']],
  ['nv', ['nv', 'n v']],
  ['as', ['as', 'a s']],
  ['ab', ['ab', 'aktiebolag']],
  ['oy', ['oy', 'oyj']],
  ['aps', ['aps']],
  ['sro', ['sro', 's r o', 'spol s r o']],
  ['doo', ['doo', 'd o o']],
  ['kft', ['kft']],
  ['zrt', ['zrt']],
]
/** These stand at the front too: "SARL Dupont". */
const AT_FRONT: ReadonlySet<string> = new Set(['sarl', 'sas', 'sci', 'snc', 'sa'])
/** So short that they are a form only at the end: "AS Logistik" is no Norwegian company. */
const ONLY_AT_END: ReadonlySet<string> = new Set(['as', 'a s', 'ab', 'sl', 's l', 'sc', 's c', 'eg', 'e g', 'oy', 'spa', 'se', 'nv', 'lp', 'sa', 's a', 'gmbh co', 'z oo', 'psa', 'aps', 'kg', 'ag', 'ev', 'ek', 'ug'])
/** In Chinese, Japanese and Arabic a form stands in the middle of the letters. */
const WRITTEN_IN: ReadonlyArray<readonly [RegExp, string]> = [
  [/股份有限公司|株式会社|\(株\)|㈱/gu, 'plc'], [/有限责任公司|有限責任公司|有限公司|有限会社|合同会社/gu, 'ltd'], [/(?<!\p{L})ذ\s?\.?\s?م\s?\.?\s?م(?!\p{L})/gu, 'llc'], [/(?<!\p{L})ش\s?\.?\s?م\s?\.?\s?م(?!\p{L})/gu, 'plc'],
]
/** The Greek forms, which would be Latin words without sense: "Α.Ε." */
const GREEK_FORMS: ReadonlyArray<readonly [RegExp, string]> = [[/(?<!\p{L})α\.?ε\.?(?!\p{L})/gu, 'sa'], [/(?<!\p{L})ε\.?π\.?ε\.?(?!\p{L})/gu, 'ltd'], [/(?<!\p{L})ο\.?ε\.?(?!\p{L})/gu, 'ohg'], [/(?<!\p{L})ι\.?κ\.?ε\.?(?!\p{L})/gu, 'ike']]

/** They say nothing about who it is, in front of a name or behind it. */
const TITLES: ReadonlySet<string> = new Set(['herr', 'herrn', 'frau', 'fraeulein', 'familie', 'fam', 'dr', 'prof', 'professor', 'med', 'dent', 'jur', 'phil', 'rer', 'nat', 'dipl', 'ing', 'mag', 'mr', 'mrs', 'ms', 'miss', 'sir', 'dame', 'rev', 'm', 'mme', 'mlle', 'monsieur', 'madame', 'mademoiselle', 'maitre', 'pan', 'pani', 'mgr', 'inz', 'hab', 'phd', 'md', 'esq', 'mba', 'bsc', 'msc', 'kyrios', 'kyria'])
const FILLERS: ReadonlySet<string> = new Set(['und', 'u', 'and', 'et', 'i', 'oraz', 'y', 'the', 'der', 'die', 'das', 'dem', 'den', 'des', 'of', 'de', 'du', 'la', 'le', 'les', 'l', 'd', 'von', 'van', 'vom', 'zu', 'zur', 'zum', 'fuer', 'for', 'pour', 'dla', 'co', 'cie', 'company', 'compagnie', 'firma', 'fa', 'ste', 'societe', 'ets', 'etablissements', 'phu', 'pphu', 'fhu', 'przedsiebiorstwo', 'sharikat', 'شركه', 'dba', 'ta', 'vel', 'z', 'w', 'in', 'im', 'am', 'an', 'a'])
const YOUNGER: ReadonlySet<string> = new Set(['jr', 'jun', 'junior', 'ii', 'iii', 'iv', 'fils', 'mlodszy', 'ml'])
const OLDER: ReadonlySet<string> = new Set(['sr', 'sen', 'senior', 'pere', 'starszy'])

/** Names that people use for each other, in the five countries. Each group is one name. */
const SHORT_NAMES: readonly string[] = [
  'robert bob rob bobby', 'william bill will billy liam', 'richard dick rick', 'james jim jimmy jamie', 'john jack johnny', 'michael mike mick michi', 'thomas tom tommy', 'edward ed eddie ted', 'charles charlie chuck', 'joseph joe joey', 'daniel dan danny', 'david dave', 'andrew andy drew', 'anthony tony', 'christopher chris', 'matthew matt', 'nicholas nick', 'samuel sam', 'benjamin ben', 'alexander alex sandy', 'steven steve stephen', 'patrick pat paddy', 'gregory greg', 'jeffrey jeff', 'kenneth ken', 'ronald ron', 'timothy tim', 'donald don', 'elizabeth liz beth betty lizzie', 'margaret maggie meg peggy', 'katherine kate kathy katie catherine', 'jennifer jen jenny', 'patricia patty trish', 'deborah debbie deb', 'susan sue susie', 'rebecca becky', 'victoria vicky', 'samantha sammy', 'barbara babs',
  'johannes hans johann hannes', 'josef sepp', 'friedrich fritz fiete', 'heinrich heinz heiner', 'wilhelm willi willy', 'ludwig lutz', 'maximilian max', 'sebastian basti', 'stefan stephan steffen', 'matthias matthes mathias', 'joachim jochen achim', 'gerhard gerd gert', 'guenther guenter', 'walther walter', 'karl carl', 'klaus claus nikolaus', 'philipp philip phil', 'katharina kathi katrin kathrin', 'elisabeth elli lisbeth sissi', 'susanne sanne', 'angelika geli', 'johanna hanna', 'andreas andi',
  'jean-pierre jeanpierre', 'frederic fred', 'philippe phil', 'catherine cathy', 'nathalie natalie', 'francois franck', 'veronique vero', 'christophe chris', 'stephane steph',
  'aleksander olek alek', 'jan janek jasiu', 'malgorzata gosia malgosia', 'katarzyna kasia', 'agnieszka aga', 'tomasz tomek', 'piotr piotrek', 'pawel pawelek', 'krzysztof krzysiek', 'anna ania', 'joanna asia', 'magdalena magda', 'michal michalek', 'stanislaw staszek', 'grzegorz grzesiek', 'wojciech wojtek', 'zbigniew zbyszek', 'barbara basia', 'ewa ewka', 'mateusz mati',
]
const GROUP_OF = new Map<string, number[]>()
for (const [number, line] of SHORT_NAMES.entries()) for (const name of line.split(' ')) GROUP_OF.set(name, [...(GROUP_OF.get(name) ?? []), number])
export const isShortFor = (a: string, b: string): boolean => {
  const of = GROUP_OF.get(a)
  return of !== undefined && (GROUP_OF.get(b)?.some((group) => of.includes(group)) ?? false)
}

const byLength = (a: readonly string[], b: readonly string[]): number => b.length - a.length
/** By the first word, the longest first, so that "gmbh co kg" is not read as "gmbh". */
const FORM_LINES = new Map<string, Array<{ words: string[]; form: string; line: string }>>()
/** "GmbH & Co. KG" is written with a word too: "GmbH und Co. KG". */
const withAnd = (line: string): string[] => [line, ...(/^(?:gmbh|g m b h|mbh|ug|ug haftungsbeschraenkt|ag|se) co\b/.test(line) ? ['und', 'u', 'and'].map((and) => line.replace(' co', ` ${and} co`)) : [])]
for (const [form, lines] of FORMS) {
  for (const line of lines) {
    for (const words of withAnd(line).map((said) => said.split(' '))) FORM_LINES.set(words[0]!, [...(FORM_LINES.get(words[0]!) ?? []), { words, form, line }].sort((a, b) => byLength(a.words, b.words)))
  }
}

export interface CleanName {
  /** What says who it is, in the order in which it stands there, each word once. */
  words: readonly Word[]
  /** All of its letters in one, so that "Nord Werk" is "Nordwerk". */
  joined: string
  form: string | null
  /** "jun." and "sen.": a father and his son. */
  age: 'younger' | 'older' | null
}

/** Names are cut where the field of a system ends, often after 30 or 35 letters. */
const CUT_FROM = 28

function wordsIn(text: string): Word[] {
  const said = text.replace(/['’`´]/gu, '')
  const words: Word[] = []
  for (const found of said.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
    const word = wordOf(found[0])
    const end = found.index + found[0].length
    // "Masch." and "Int.", and not "S.A." and the end of a sentence like "Ltd."
    const isCut = (found[0].length >= 3 && !/\d/.test(found[0]) && (said[end] === '.' || (end === said.length && said.length >= CUT_FROM))) || (found[0].length === 1 && said[end] === '.')
    words.push(isCut ? { ...word, isCut: true } : word)
  }
  return words
}

/** A form at the end of a name that did not fit into its field: "GmbH & C", "UG (haftungsbes". Of those that it can be, the shortest. */
function cutForm(all: readonly Word[], at: number): { words: string[]; form: string; line: string } | null {
  const rest = all.slice(at).map(({ written }) => written)
  if (at === 0 || rest.length < 2) return null
  const can = (FORM_LINES.get(rest[0]!) ?? []).filter(({ words }) => words.length >= rest.length && words.join(' ') !== rest.join(' ') && words.slice(0, rest.length - 1).every((word, more) => word === rest[more]) && words[rest.length - 1]!.startsWith(rest.at(-1)!))
  // a whole form is none that is cut
  return can.length === 0 || FORM_LINES.get(rest[0]!)!.some(({ words }) => words.join(' ') === rest.join(' ')) ? null : can.at(-1)!
}

/** Null: there is no name in it. */
export function cleanName(text: string): CleanName | null {
  let said = even(text)
  let form: string | null = null
  for (const [written, name] of /\p{Script=Greek}/u.test(said) ? GREEK_FORMS : WRITTEN_IN) {
    const rest = said.replace(written, ' ')
    if (rest !== said && /[\p{L}\p{N}]/u.test(rest)) [said, form] = [rest, form ?? name]
  }
  const all = wordsIn(said)
  const isLong = said.trimEnd().length >= CUT_FROM
  const isTaken = new Array<boolean>(all.length).fill(false)
  // the whole name can be one of these words, and then it is a name: "AS", "Ing"
  const mayTake = () => isTaken.filter((taken) => !taken).length > 1
  for (let at = 0; at < all.length; at++) {
    const found = (isLong ? cutForm(all, at) : null) ?? FORM_LINES.get(all[at]!.written)?.find(({ words, line }) => {
      if (words.some((word, more) => all[at + more]?.written !== word)) return false
      const end = at + words.length
      if (end - at >= all.length) return false
      if (at === 0) return AT_FRONT.has(line)
      // behind a short one only a place may stand: "Nordwerk AG Hamburg"
      return !ONLY_AT_END.has(line) || end === all.length || (end >= all.length - 2 && words[0]!.length > 1 && line.length > 1 && !['as', 'sa', 'se', 'sl', 'sc', 'spa', 'ab'].includes(line))
    })
    if (!found) continue
    form ??= found.form
    for (let more = 0; more < found.words.length && at + more < all.length; more++) isTaken[at + more] = true
    at += found.words.length - 1
  }
  let age: CleanName['age'] = null
  for (const [at, { written }] of all.entries()) {
    if (isTaken[at]) continue
    const sign = YOUNGER.has(written) ? 'younger' : OLDER.has(written) ? 'older' : null
    if (sign !== null && at > 0 && mayTake()) [age, isTaken[at]] = [sign, true]
    // one letter with a full stop is somebody's first name
    else if ((TITLES.has(written) || FILLERS.has(written)) && !(written.length === 1 && all[at]!.isCut && (written !== 'm' || all.length < 3)) && mayTake()) isTaken[at] = true
  }
  const words: Word[] = []
  for (const [at, word] of all.entries()) if (!isTaken[at] && !words.some(({ written }) => written === word.written)) words.push(shorter(word))
  if (words.length === 0) return null
  return { words, joined: words.map(({ written }) => written).join(''), form, age }
}

/** What people write short without a full stop, so that nobody sees that it goes on. */
const WHOLE: Readonly<Record<string, string>> = {
  intl: 'international', mfg: 'manufacturing', svc: 'services', svcs: 'services', bros: 'brothers', assoc: 'associates', mgmt: 'management', grp: 'group', hldgs: 'holdings', ind: 'industries', dept: 'department', natl: 'national', gebr: 'gebrueder', sohn: 'soehne', etechnik: 'elektrotechnik', frs: 'freres',
}
/** "Baugesellschaft mbH" and "Bau GmbH", "Handelsges." and "Handels". */
function shorter(word: Word): Word {
  const rest = word.written.replace(/(?<=.{3})(?:gesellschaft|ges)$/, '')
  if (word.written === 'immo') return { ...word, isCut: true }
  const whole = WHOLE[word.written]
  if (whole !== undefined) return { written: whole, bare: whole }
  return rest === word.written ? word : { written: rest, bare: word.bare.replace(/(?<=.{3})(?:gesellschaft|ges)$/, '') }
}
