/**
 * "On from the start" (RDY-2, #2128; docs/agents/new-parts.md#on-from-the-start): in which order the parts become usual, one line for each part, and the one
 * line that says how far that has gone. It is about areas and organisations that are new. One that exists keeps what it has: when an area or an organisation
 * is made, the store writes down what it began with, and nothing here changes that afterwards. Whoever does not want one of them turns it off.
 *
 * - Step 1: it needs nothing, and nothing leaves the company's network with it until an administrator names a place, such as the address that a schedule calls.
 * - Step 2: it needs only what is there anyway, a model that the area has chosen for its agents or a Runtime. What leaves goes to those models and nowhere else.
 * - `first`: something comes before it. `decide`: the customer says yes, because of where texts go or what people may do then. `set_up`: it does nothing until
 *   somebody sets something up. `try`: it was only tried with made-up services, so somebody tries it with a real one first.
 */
import type { StudioPartsGroup } from '../new-parts/index.ts'
import type { AreaPartName } from './area-parts.ts'
import type { PartWords } from './index.ts'

/** The one line: each step with the release from which it is on in what is new. Null, as today: nobody gets it by itself. To turn the first group on, write the number of the release into step 1. */
export const ON_FROM_THE_START: Readonly<Record<StartStep, `${number}.${number}.${number}` | null>> = { 1: null, 2: null }

export const START_STEPS = [1, 2] as const
export type StartStep = (typeof START_STEPS)[number]

export interface Before<Words> {
  first: 'decide' | 'set_up' | 'try'
  what: Words
}

/** The parts of an area. */
export const PART_FROM_START: Readonly<Record<AreaPartName, StartStep | Before<PartWords>>> = {
  settings: 1,
  changes_overview: 1,
  runs: 1,
  usage: 1,
  budgets: 1,
  schedules: 1,
  start_lists: 1,
  tours: 1,
  chat: 2,
  files: 2,
  questions: 2,
  answer_sources: 2,
  quality: 2,
  knowledge: { first: 'try', what: { en: 'A real document system and a model for the search by meaning over a real account', de: 'Ein echtes Dokumentensystem und ein Modell für die Suche nach der Bedeutung über ein echtes Konto' } },
  knowledge_facts: { first: 'try', what: { en: 'The same as the knowledge bases, on which it stands', de: 'Dasselbe wie bei den Wissensbasen, auf denen es steht' } },
  run_questions: { first: 'try', what: { en: 'How well a real model understands the questions', de: 'Wie gut ein echtes Modell die Fragen versteht' } },
  translations: { first: 'try', what: { en: 'How well a real model translates', de: 'Wie gut ein echtes Modell übersetzt' } },
  memory: { first: 'decide', what: { en: 'What agents may remember about people, and for how long', de: 'Was Agenten sich über Menschen merken dürfen und wie lange' } },
  organization_rules: { first: 'decide', what: { en: 'Studio gives rules to this area, and hears which ones work here', de: 'Studio gibt diesem Bereich Regeln und erfährt, welche hier gelten' } },
  signs: { first: 'decide', what: { en: 'Studio hears each hour whether agents answer, and each question to a model costs a little', de: 'Studio erfährt jede Stunde, ob Agenten antworten, und jede Frage an ein Modell kostet ein wenig' } },
  model_choice: { first: 'decide', what: { en: 'Studio hears what the models of this area cost and what they can do', de: 'Studio erfährt, was die Modelle dieses Bereichs kosten und was sie können' } },
  models: { first: 'decide', what: { en: 'To which other vendors of models the texts of a case may go', de: 'An welche anderen Anbieter von Modellen die Texte eines Falls gehen dürfen' } },
  connections: { first: 'decide', what: { en: 'Which systems agents may read and change', de: 'Welche Systeme Agenten lesen und ändern dürfen' } },
  across: { first: 'decide', what: { en: 'Which sources agents may ask together, so that keys of one go to another', de: 'Welche Quellen Agenten zusammen fragen dürfen, sodass Schlüssel der einen an eine andere gehen' } },
  app_sources: { first: 'try', what: { en: 'A real account at one of the four systems, with the check of a connection', de: 'Ein echtes Konto bei einem der vier Systeme, mit der Prüfung einer Verbindung' } },
  mcp: { first: 'decide', what: { en: 'Which servers get what an agent gives a tool', de: 'Welche Server bekommen, was ein Agent einem Werkzeug gibt' } },
  web: { first: 'decide', what: { en: 'Which sites agents may read, and which search service hears what they look for', de: 'Welche Websites Agenten lesen dürfen und welcher Suchdienst erfährt, wonach sie suchen' } },
  channels: { first: 'decide', what: { en: 'That conversations go through Microsoft, Slack or Telegram', de: 'Dass Gespräche über Microsoft, Slack oder Telegram gehen' } },
  a2a: { first: 'decide', what: { en: 'With which agents outside the agents here may work', de: 'Mit welchen Agenten außerhalb die Agenten hier arbeiten dürfen' } },
  alerts: { first: 'decide', what: { en: 'Who is told, and at which addresses', de: 'Wer es erfährt und an welchen Adressen' } },
  flows: { first: 'decide', what: { en: 'Whether agents may ask people outside by email, and at which domains', de: 'Ob Agenten Personen außerhalb per E-Mail fragen dürfen und bei welchen Domains' } },
  public_agents: { first: 'decide', what: { en: 'Which agents people without an account may talk with, and on which websites', de: 'Mit welchen Agenten Menschen ohne Konto reden dürfen und auf welchen Websites' } },
  programs: { first: 'decide', what: { en: 'Which addresses are told about runs', de: 'Welche Adressen von Läufen erfahren' } },
  event_addresses: { first: 'decide', what: { en: 'Which systems may start an agent from outside', de: 'Welche Systeme einen Agenten von außen starten dürfen' } },
  outside_index: { first: 'set_up', what: { en: 'An index outside for the documents', de: 'Ein Index außerhalb für die Dokumente' } },
  sealed_box: { first: 'set_up', what: { en: 'The service of the sealed boxes', de: 'Der Dienst der abgeschlossenen Boxen' } },
  computers: { first: 'set_up', what: { en: 'The service of the sealed boxes, with computers', de: 'Der Dienst der abgeschlossenen Boxen, mit Computern' } },
  workbench: { first: 'set_up', what: { en: 'The service of the sealed boxes, with a shell', de: 'Der Dienst der abgeschlossenen Boxen, mit einer Kommandozeile' } },
  hosted: { first: 'decide', what: { en: 'Only for a trial that somebody else runs for you', de: 'Nur für einen Versuch, den jemand anders für Sie betreibt' } },
}

/** The groups of Studio. */
export const GROUP_FROM_START: Readonly<Record<StudioPartsGroup, StartStep | Before<string>>> = {
  org: 1,
  flw: 1,
  lib: 1,
  cht: 2,
  fil: 2,
  qua: { first: 'decide', what: 'Whether tests out of real cases come to Studio, without the names of people' },
  dat: { first: 'decide', what: 'Whether the names of tables and columns come from a Runtime to Studio' },
  sbx: { first: 'set_up', what: 'The service of the sealed boxes at a Runtime' },
  obs: { first: 'decide', what: 'Numbers and names of agents come from the Runtimes to Studio' },
  saf: { first: 'decide', what: 'Who writes rules for all Runtimes, and who approves them' },
  mem: { first: 'decide', what: 'What agents may remember about people, and for how long' },
  opn: { first: 'decide', what: 'Which programs reach Studio with a token' },
  cnx: { first: 'decide', what: 'Which systems agents may read and change' },
  mdl: { first: 'decide', what: 'To which other vendors of models the texts of a case may go' },
  chn: { first: 'decide', what: 'That conversations go through Microsoft, Slack or Telegram' },
  kbs: { first: 'try', what: 'A real document system over a real account' },
  hst: { first: 'decide', what: 'A trial costs units, and somebody else runs the Runtime' },
}

const isStep = (one: unknown): one is StartStep => typeof one === 'number'
type StepsOn = Readonly<Record<StartStep, string | null>>
const of = <Name extends string>(list: Readonly<Record<Name, StartStep | object>>, on: StepsOn): Name[] =>
  (Object.entries(list) as Array<[Name, StartStep | object]>).filter(([, step]) => isStep(step) && on[step] !== null).map(([name]) => name)

/** The parts that an area begins with when it is made. */
export const partsFromStart = (on: StepsOn = ON_FROM_THE_START): AreaPartName[] => of(PART_FROM_START, on).sort()
/** The groups that an organisation begins with when it is made. */
export const groupsFromStart = (on: StepsOn = ON_FROM_THE_START): StudioPartsGroup[] => of(GROUP_FROM_START, on).sort()
