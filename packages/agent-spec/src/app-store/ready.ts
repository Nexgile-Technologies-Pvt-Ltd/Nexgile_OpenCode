/**
 * The projects that come with Nexgile and are ready to work: whole packages with their own tests, over all areas of work. Five of them are
 * the templates of `../templates` (TMS-2), which also show how agents work together; the others lie in `packages/agent-spec/ready`.
 * `scripts/templates.ts` writes both into modules, so that a browser has each of them only when somebody looks at it.
 *
 * Nothing in them names a company or a person. A project needs what `summaryOf` says: business systems, a model, people in roles.
 */
import type { PackageFiles } from '../files/index.ts'
import { isTemplateId, newPackage, TEMPLATE_IDS, templateFiles, type TemplateId } from '../templates/index.ts'
import { INDUSTRY_FILES, INDUSTRY_READY, INDUSTRY_READY_IDS, type Industry, type IndustryReadyId } from './industries.ts'
import type { StoreArea, StoreSummary } from './summary.ts'
import type { NewPartsGroup } from '../new-parts/index.ts'
import type { ToChange } from './what-to-change.ts'

/** Those that are no templates. The folder of each is `packages/agent-spec/ready/<id>`. */
export const OWN_READY_IDS = ['help-answers', 'answer-comments', 'enquiries', 'offer', 'prepare-visit', 'leave-request', 'expenses', 'help-desk', 'it-tickets', 'repair-mistake', 'plan-sprint', 'set-up-project', 'late-delivery', 'contract-check', 'data-request', ...INDUSTRY_READY_IDS] as const
export type ReadyId = TemplateId | (typeof OWN_READY_IDS)[number]

export interface Ready {
  id: ReadyId
  area: StoreArea
  /** The industry that it was written for. Without it, every company can use it. */
  industry?: Industry
  /** The new parts of Studio without which nobody can go on with it: it stands in the store where all of them are switched on. */
  needs?: readonly NewPartsGroup[]
  /** The title and the description of its package. */
  title: string
  description: string
}

/** Those that every company can use come first, by area of work in the order of `STORE_AREAS`, and then those for one industry. */
export const READY: readonly Ready[] = [
  {
    id: 'help-answers',
    area: 'customer-service',
    title: 'Answers from your help texts',
    description: 'A customer asks a question. An agent looks for the answer in your own texts, and names the text it comes from. When the texts do not say it, a person of the service team answers.',
  },
  {
    id: 'answer-comments',
    area: 'customer-service',
    title: 'Answer mentions and comments',
    needs: ['cnx', 'fil', 'flw', 'lib', 'qua'],
    description: 'People write about you on X, and under your videos and pictures. An agent sorts what is new and drafts an answer to each one, a table says which of them get one, and a person sees each answer as it will look before anybody else does. The page of the round says what went out, what somebody has to look at, which messages wait, and how the campaigns go.',
  },
  {
    id: 'supervisor',
    area: 'customer-service',
    title: 'Goodwill after a complaint',
    description: 'A customer complains. One agent leads the case, its helpers look things up at the same time, and code calculates and books the goodwill.',
  },
  {
    id: 'handover',
    area: 'customer-service',
    title: 'From the front desk to finance',
    description: 'A customer writes. The front desk answers questions itself. When it is about money, it hands the case to finance, which has other rights, and is done with it.',
  },
  {
    id: 'enquiries',
    area: 'sales',
    title: 'Sort new enquiries',
    description: 'Somebody writes to the sales team. An agent reads what they want, a decision table says what happens next and why, and a second agent drafts the answer. What is no enquiry leaves the line, and nobody has to read it first.',
  },
  {
    id: 'offer',
    area: 'sales',
    title: 'Offer from a request',
    description: 'A customer writes what they need. An agent finds the goods and how many of each. Code looks up the prices, adds them up and takes off the discount, and a person agrees to large offers. A second agent writes the words of the letter, and every number in it comes from code.',
  },
  {
    id: 'prepare-visit',
    area: 'sales',
    title: 'Prepare a visit',
    needs: ['cnx', 'fil', 'flw', 'qua'],
    description: 'Somebody goes to see a customer. Three systems say who the company is, who works there and how to get there with the traffic of that hour, and an agent writes down what to talk about. The result is one page and a map. When a street is in several towns, a person says which one is meant.',
  },
  {
    id: 'leave-request',
    area: 'people',
    title: 'Leave request',
    description: 'Somebody writes in their own words when they want to be away. An agent takes the days out of the text. A decision table says yes at once where the rules are clear, and asks the manager in every other case. It never says no by itself.',
  },
  {
    id: 'fixed-flow',
    area: 'finance',
    title: 'Refund from a letter',
    description: 'A customer asks for money back in a letter. An agent reads the letter, and code looks at the invoice, decides by a rule and books the refund.',
  },
  {
    id: 'side-by-side',
    area: 'finance',
    title: 'The claims of a day',
    description: 'Many claims arrive on one day. An agent reads each of them, five at a time. Code checks every result with a rule, and only then the refunds are booked.',
  },
  {
    id: 'maker-reviewer',
    area: 'finance',
    title: 'New bank details of a supplier',
    description: 'A supplier writes that its bank details have changed. One agent takes them out of the letter, another one compares them with the letter, and a person decides.',
  },
  {
    id: 'expenses',
    area: 'finance',
    title: 'Check an expense report',
    description: 'Somebody comes back from a journey and hands in their receipts. An agent reads each receipt, and code holds it against the limits of the company. What fits is added up, and a person in finance looks only at what does not.',
  },
  {
    id: 'help-desk',
    area: 'it',
    title: 'Help desk to talk with',
    needs: ['cht', 'kbs'],
    description: 'People at work ask in a chat, on their page or in Teams. An agent answers from your guides and says where it stands, opens a ticket once the person says yes, and orders a new device after a yes of the IT lead.',
  },
  {
    id: 'it-tickets',
    area: 'it',
    title: 'Sort the tickets of the IT desk',
    description: 'A new ticket comes in. An agent reads it, a decision table says how urgent it is, and the ticket gets its category, its priority and a note that says why. When something stops everybody from working, the person on call hears of it at once.',
  },
  {
    id: 'repair-mistake',
    area: 'it',
    title: 'Repair a small mistake',
    needs: ['cnx', 'sbx'],
    description: 'Somebody writes an issue. An agent reads it, and a small mistake is repaired on a branch of its own, with a test that shows it. A person sees every changed line before a pull request is opened, and nothing is ever merged by itself. What is larger than a small mistake, or what nobody can find out, goes to the team.',
  },
  {
    id: 'plan-sprint',
    area: 'it',
    title: 'Plan a sprint',
    needs: ['cnx', 'fil', 'flw', 'qua'],
    description: 'Which issues of the backlog may go into the next sprint say your own rules. An agent chooses among them for the goal of the sprint, and code counts that no more goes in than the team can do. The product owner sees the list before the sprint starts in Jira. When it is over, what is still open goes into the next one, and there is a page about what was done.',
  },
  {
    id: 'set-up-project',
    area: 'operations',
    title: 'Set up a project',
    needs: ['cnx', 'fil', 'flw', 'lib', 'qua'],
    description: 'An order has come in. In Asana the project begins with your template, with all its days moved to the new beginning. In Trello it gets a board with lists and labels. An agent reads the order and adds what this one needs beside the usual work, a person sees who gets in before they do, and in the end there is a page with the link to everything that was made.',
  },
  {
    id: 'late-delivery',
    area: 'operations',
    title: 'A delivery comes late',
    description: 'A supplier writes that a part comes later. An agent looks up in your own documents which orders need this part and who is waiting for them. A decision table says how bad it is, and the planner decides whether to wait or to buy elsewhere.',
  },
  {
    id: 'contract-check',
    area: 'legal',
    title: 'Check a contract against your rules',
    description: 'A contract comes in. An agent finds what it says about five points and quotes the words. Code looks whether each quote stands in the contract, and holds every point against the rules of your company. A lawyer reads only what does not fit.',
  },
  {
    id: 'data-request',
    area: 'legal',
    title: 'Somebody asks for their data',
    description: 'A person writes that they want to see, correct or delete what you know about them. An agent reads what they want, a rule looks whether the message comes from the address that you know, and the person who is responsible for privacy gets a list of what has to be done until when. Nothing is deleted or sent by itself.',
  },
  ...INDUSTRY_READY,
]
export const READY_IDS: readonly ReadyId[] = [...OWN_READY_IDS, ...TEMPLATE_IDS]

const FILES: Readonly<Record<Exclude<(typeof OWN_READY_IDS)[number], IndustryReadyId>, () => Promise<{ default: Readonly<Record<string, string>> }>>> = {
  'help-answers': () => import('./files/help-answers.ts'),
  'answer-comments': () => import('./files/answer-comments.ts'),
  enquiries: () => import('./files/enquiries.ts'),
  offer: () => import('./files/offer.ts'),
  'prepare-visit': () => import('./files/prepare-visit.ts'),
  'plan-sprint': () => import('./files/plan-sprint.ts'),
  'set-up-project': () => import('./files/set-up-project.ts'),
  'leave-request': () => import('./files/leave-request.ts'),
  expenses: () => import('./files/expenses.ts'),
  'help-desk': () => import('./files/help-desk.ts'),
  'it-tickets': () => import('./files/it-tickets.ts'),
  'repair-mistake': () => import('./files/repair-mistake.ts'),
  'late-delivery': () => import('./files/late-delivery.ts'),
  'contract-check': () => import('./files/contract-check.ts'),
  'data-request': () => import('./files/data-request.ts'),
}

const isForIndustry = (id: string): id is IndustryReadyId => (INDUSTRY_READY_IDS as readonly string[]).includes(id)

export const isReadyId = (id: string): id is ReadyId => (READY_IDS as readonly string[]).includes(id)

/** The files of a ready project. `name`: what the new package is called. It has to be a name that a package can have. */
export async function filesOfReady(id: ReadyId, name: string = id): Promise<PackageFiles> {
  if (isTemplateId(id)) return templateFiles(id, name)
  const { default: files } = await (isForIndustry(id) ? INDUSTRY_FILES[id] : FILES[id])()
  return newPackage(files, id, name)
}

/** What a page says about each of them, without reading their files. */
export const summariesOfReady = async (): Promise<Readonly<Record<ReadyId, StoreSummary>>> => (await import('./files/summaries.ts')).default as Readonly<Record<ReadyId, StoreSummary>>

/** What a company changes in it before it works with it, the most important thing first. */
export const whatToChange = async (id: ReadyId): Promise<readonly ToChange[]> => (await import('./what-to-change.ts')).default[id]

/** Further words with which people look for each of them, for `findProjects`. */
export const searchWords = async (): Promise<Readonly<Record<ReadyId, string>>> => (await import('./search-words.ts')).default
