/**
 * What a company changes before it works with a ready project (LIB-4): the page of each project shows it beside what it needs. The most important thing comes first. `file` is where it
 * stands in the package. A page loads this only when somebody looks at a project.
 */
import type { ReadyId } from './ready.ts'

export interface ToChange {
  file: string
  what: string
}

const WHAT_TO_CHANGE: Readonly<Record<ReadyId, readonly ToChange[]>> = {
  'help-answers': [
    { file: 'documents/delivery.md', what: 'Your own help texts. The three in the project are made up. A few hundred of them belong into a knowledge base.' },
    { file: 'agents/help-desk.yaml', what: 'How your company speaks with customers, and what the agent never answers.' },
    { file: 'workflows/answer.yaml', what: 'Who answers when the texts do not say it, and after how many hours the next one is asked.' },
  ],
  supervisor: [
    { file: 'connections.yaml', what: 'Your finance system in the place of the made-up one.' },
    { file: 'ontology/rules/goodwill-allowed.yaml', what: 'Who gets goodwill, and how much. It is 10 percent for a small trouble and 20 percent for a serious one here.' },
    { file: 'ontology/actions/book-refund.yaml', what: 'From which amount on a person says yes. It is 50 euros here, and 1000 euros for all of a day.' },
    { file: 'agents/case-lead.yaml', what: 'When a case is a small trouble and when it is a serious one.' },
  ],
  handover: [
    { file: 'connections.yaml', what: 'Your finance system in the place of the made-up one.' },
    { file: 'agents/front-desk.yaml', what: 'What the front desk answers itself, and what it hands on.' },
    { file: 'ontology/rules/refund-allowed.yaml', what: 'When your company pays money back.' },
    { file: 'ontology/actions/book-refund.yaml', what: 'From which amount on a person says yes. It is 100 euros here, and 5000 euros for all of a day.' },
  ],
  enquiries: [
    { file: 'ontology/rules/next-step.yaml', what: 'What makes an enquiry a large one, and how fast you answer. Here it is large from 200 people or 20000 euros on.' },
    { file: 'agents/enquiry-reader.yaml', what: 'What you sell, so that the agent knows an enquiry from an advertisement.' },
    { file: 'agents/answer-writer.yaml', what: 'How your sales team writes.' },
  ],
  offer: [
    { file: 'ontology/rules/price-of.yaml', what: 'Your own goods and prices. The five in the project are made up.' },
    { file: 'ontology/rules/discount.yaml', what: 'Your discounts, and from which sum on a person says yes. It is 10000 euros here.' },
    { file: 'agents/request-reader.yaml', what: 'The names that customers use for your goods, when the goods are others.' },
    { file: 'agents/offer-writer.yaml', what: 'How your offers sound.' },
  ],
  'answer-comments': [
    { file: 'connections.yaml', what: 'Your accounts at X, YouTube, Instagram and Instantly. What you do not use can wait: the page of the round then says that it gave no answer.' },
    { file: 'skills/what-everybody-may-know/SKILL.md', what: 'The facts about your shop that may stand in a public answer. The agent knows no others.' },
    { file: 'ontology/rules/gets-an-answer.yaml', what: 'Which kinds of comments get an answer, and the words that never stand in one. Money, links and accounts are held back here.' },
    { file: 'ontology/actions/answer-on-x.yaml', what: 'Who says yes before an answer goes out on X. The files for YouTube and Instagram beside it say the same for these two.' },
    { file: 'workflows/round.yaml', what: 'How far a round looks back, when it starts by itself, and what stands on its page.' },
  ],
  'prepare-visit': [
    { file: 'connections.yaml', what: 'The accounts for Apollo and Google Maps. LinkedIn can wait: without it only one line of the page is missing.' },
    { file: 'ontology/rules/be-there.yaml', what: 'How long before the visit somebody has to be there. It is ten minutes by car and five by train here.' },
    { file: 'ontology/actions/learn-about-company.yaml', what: 'Who says yes before Apollo takes a credit for a company that nobody has saved, and how many there may be in a day. It is 20 here.' },
    { file: 'agents/talk-writer.yaml', what: 'What your sales team wants to talk about on a first visit.' },
    { file: 'workflows/visit.yaml', what: 'What stands on the page, in which language and time zone, and who is asked when a street is in several towns.' },
  ],
  'plan-sprint': [
    { file: 'connections.yaml', what: 'The account for Jira. With Jira on your own servers, write “jira-data-center” as its app: it can do all of this too.' },
    { file: 'ontology/rules/may-go-in.yaml', what: 'What may go into a sprint. An issue of more than 8 points is too large here, and one with a flag waits.' },
    { file: 'ontology/actions/start-sprint-in-jira.yaml', what: 'Who says yes before a sprint starts. The file for its end beside it says the same.' },
    { file: 'agents/sprint-planner.yaml', what: 'How the agent chooses, and what your team works on. It builds software for a shop here.' },
    { file: 'documents/how-we-plan-sprints.md', what: 'How your team plans. Every rule names the sentence that it comes from.' },
  ],
  'set-up-project': [
    { file: 'connections.yaml', what: 'The accounts for Asana and Trello. Whoever has only one of them connects that one, and takes the other one out of “where” in the two workflows.' },
    { file: 'skills/usual-work/SKILL.md', what: 'The work that nearly every project of yours has. A board in Trello begins with it.' },
    { file: 'workflows/set-up.yaml', what: 'The lists of a board and its labels, and your time zone, which stands there twice. In Asana, sections and fields come from your template.' },
    { file: 'ontology/actions/let-in-asana.yaml', what: 'Who says yes before people get in. The file for Trello beside it says the same for a board.' },
    { file: 'agents/plan-writer.yaml', what: 'What your company does. It fits out shops here.' },
  ],
  'leave-request': [
    { file: 'ontology/rules/leave.yaml', what: 'When the answer is yes without a person. Here a leave of up to two weeks is fine when it begins in a week or later.' },
    { file: 'agents/request-reader.yaml', what: 'The kinds of leave that your company has.' },
    { file: 'workflows/leave.yaml', what: 'Who is asked, and who stands in for them. When managers ask for leave too, add the email address of the person to the input, and name it under never_by: then nobody is asked about their own leave.' },
  ],
  'fixed-flow': [
    { file: 'connections.yaml', what: 'Your finance system in the place of the made-up one.' },
    { file: 'ontology/rules/refund-allowed.yaml', what: 'When your company pays money back.' },
    { file: 'ontology/actions/book-refund.yaml', what: 'From which amount on a person says yes. It is 500 euros here, and 5000 euros for all of a day.' },
  ],
  'side-by-side': [
    { file: 'connections.yaml', what: 'Your finance system in the place of the made-up one.' },
    { file: 'ontology/rules/claim-holds.yaml', what: 'Which claims are paid at once, and which a person looks at.' },
    { file: 'ontology/actions/book-refund.yaml', what: 'From which amount on a person says yes, and how much may be paid in one day.' },
    { file: 'workflows/claims.yaml', what: 'How many claims are read at the same time. It is five here.' },
  ],
  'maker-reviewer': [
    { file: 'connections.yaml', what: 'The system in which your suppliers stand in the place of the made-up one.' },
    { file: 'ontology/rules/change-possible.yaml', what: 'What a program has to check before a person decides.' },
    { file: 'ontology/actions/change-iban.yaml', what: 'Who says yes. Here it is always a person, and never more than ten changes in a day. Keep both. With "format: iban" at the account in its input, one with a wrong digit is refused before anybody is asked.' },
  ],
  expenses: [
    { file: 'ontology/rules/item-fits.yaml', what: 'Your limits for hotels, meals and travel. Here they are 180, 45 and 400 euros.' },
    { file: 'agents/receipt-reader.yaml', what: 'What counts as a meal or as travel in your company.' },
    { file: 'workflows/report.yaml', what: 'Who looks at what does not fit. When people in finance hand in reports too, add the email address of the person to the input, and name it under never_by: then nobody decides about their own report.' },
  ],
  'help-desk': [
    { file: 'connections.yaml', what: 'Your own service desk, and the knowledge base with your own guides. The three texts under documents are only for tests.' },
    { file: 'agents/help-desk.yaml', what: 'What the agent helps with and how it speaks, and the questions that people see before they write the first one.' },
    { file: 'ontology/actions/order-device.yaml', what: 'Who agrees to a new device, who stands in for them, and which devices there are.' },
  ],
  'it-tickets': [
    { file: 'connections.yaml', what: 'Your own service desk. The project was made for ServiceNow. For another system the read and the action have to be written again.' },
    { file: 'ontology/rules/priority.yaml', what: 'How urgent a ticket is in your company, and when the person on call hears of it.' },
    { file: 'agents/ticket-reader.yaml', what: 'The categories of your desk, and the names of your own programs.' },
  ],
  'repair-mistake': [
    { file: 'connections.yaml', what: 'Your Git server. In which repositories agents work and which files no agent changes, an administrator says in the Console.' },
    { file: 'ontology/actions/open-pull-request.yaml', what: 'Who looks at a change before the pull request is opened. Here it is the team, and its lead after a day.' },
    { file: 'ontology/rules/is-it-for-us.yaml', what: 'The label with which people hand an issue to the agents. It is "small-repair" here.' },
    { file: 'ontology/rules/who-goes-on.yaml', what: 'What an agent repairs at once, and what the team decides first.' },
    { file: 'workflows/repair-issue.yaml', what: 'The image with your language, the places where packages come from, how often it may repair a red check, and what a run may cost.' },
    { file: 'agents/repairer.yaml', what: 'How your team works: how you name commits, where tests stand, and what every pull request says.' },
  ],
  'late-delivery': [
    { file: 'documents/order-book.md', what: 'Your own orders. For live numbers, a read of your system is better than a text.' },
    { file: 'ontology/rules/how-bad.yaml', what: 'When the planner has to decide. Here it is after more than five days or with more than three orders.' },
    { file: 'workflows/delay.yaml', what: 'Who plans, and who stands in for them.' },
  ],
  'contract-check': [
    { file: 'ontology/rules/point-fits.yaml', what: 'The rules of your company for the five points: liability, notice, payment, renewal and the law. Write this table with your lawyer.' },
    { file: 'agents/clause-finder.yaml', what: 'More points, when five are not enough. Each one needs its rows in the table too.' },
    { file: 'workflows/contract.yaml', what: 'Who reads what does not fit.' },
  ],
  'data-request': [
    { file: 'ontology/rules/what-to-do.yaml', what: 'Your own systems in the lists of what has to be done, and the times that your law gives you.' },
    { file: 'agents/answer-writer.yaml', what: 'How your company writes about this, and in which languages.' },
    { file: 'workflows/request.yaml', what: 'Who is responsible for privacy.' },
  ],
  'new-customer': [
    { file: 'documents/names-to-check.md', what: 'Your own list of names that need a second look. The names in it are made up. A large list belongs into a knowledge base, or into the system that you use for it.' },
    { file: 'ontology/rules/papers-needed.yaml', what: 'Which papers a person and a company have to send.' },
    { file: 'documents/how-we-open-accounts.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
    { file: 'ontology/rules/next-step.yaml', what: 'Who looks at a name that is similar to one of a list.' },
  ],
  'loan-papers': [
    { file: 'ontology/rules/papers-needed.yaml', what: 'Which papers you ask for, for each kind of loan. How many months and years stands in the condition and in the words of a row: change both.' },
    { file: 'ontology/rules/what-is-left.yaml', what: 'How much a household needs each month. It is 850 euros for the first person and 350 euros for each other one here.' },
    { file: 'ontology/rules/next-step.yaml', what: 'From which amount on the head of loans decides too.' },
    { file: 'documents/how-we-check-loans.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
  ],
  'unknown-payment': [
    { file: 'ontology/rules/how-fast.yaml', what: 'When a card has to be blocked at once, and which case comes first.' },
    { file: 'ontology/actions/open-case.yaml', what: 'Where your cases are kept, and how many can be opened on one day. It is 300 here.' },
    { file: 'workflows/unknown-payment.yaml', what: 'How long somebody has to block a card. It is 15 minutes here, and then the stand-in is asked.' },
    { file: 'documents/unknown-payments.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
  ],
  'bank-complaint': [
    { file: 'ontology/rules/days-to-answer.yaml', what: 'How many working days you have for each kind of complaint. Ask your legal team for the numbers of your country.' },
    { file: 'documents/how-we-answer-complaints.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
    { file: 'agents/letter-writer.yaml', what: 'How you speak with customers, and what stands at the end of a letter.' },
    { file: 'workflows/complaint.yaml', what: 'Who answers, and after how many days the head of the team hears of it.' },
  ],
  'incoming-claims': [
    { file: 'ontology/rules/what-is-needed.yaml', what: 'Which papers you ask for, for each kind of damage.' },
    { file: 'ontology/rules/which-way.yaml', what: 'Up to which amount a claim goes the fast way. It is 1000 euros here, and an expert looks at everything above 10000 euros.' },
    { file: 'ontology/rules/contract-holds.yaml', what: 'What each of your contracts covers.' },
    { file: 'documents/how-we-sort-claims.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
  ],
  'car-claim': [
    { file: 'ontology/rules/usual-price.yaml', what: 'The usual prices of an hour of work and of paint, as your garages have agreed to them.' },
    { file: 'ontology/rules/contract-pays.yaml', what: 'What each of your contracts pays for, by the cause of the damage.' },
    { file: 'ontology/rules/who-decides.yaml', what: 'From which amount on a person looks at every claim. It is 3000 euros here.' },
    { file: 'documents/how-we-check-bills.md', what: 'Your own words for these rules. The rules name this text as their source, so change both together.' },
    { file: 'workflows/check-bill.yaml', what: 'Who is asked, how long they have, and who stands in for them.' },
  ],
  'contract-answers': [
    { file: 'documents/words.md', what: 'The words that your contracts use, in plain language. The agent looks them up to explain them.' },
    { file: 'ontology/rules/may-we-answer.yaml', what: 'Which questions always go to a person.' },
    { file: 'agents/contract-reader.yaml', what: 'How you speak with your customers.' },
    { file: 'workflows/question.yaml', what: 'Who answers when the contract does not say it.' },
  ],
  'cancel-contract': [
    { file: 'ontology/rules/special-reason.yaml', what: 'For which reasons a contract may end at once in your country.' },
    { file: 'ontology/rules/last-day.yaml', what: 'How a contract goes on when somebody cancels too late. It is one more year here.' },
    { file: 'documents/how-we-end-contracts.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
    { file: 'agents/confirmation-writer.yaml', what: 'How you say goodbye to a customer.' },
  ],
  appointment: [
    { file: 'ontology/rules/how-urgent.yaml', what: 'Which signs go to a person at once. Let your doctors read this table before you use it.' },
    { file: 'ontology/rules/fitting-times.yaml', what: 'How many times are offered. It is three here.' },
    { file: 'documents/how-we-give-appointments.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
    { file: 'workflows/appointment.yaml', what: 'The free times come in with the message. Your calendar can send them, or a step reads them there.' },
  ],
  'plain-letter': [
    { file: 'agents/plain-writer.yaml', what: 'How you speak with patients: polite or familiar, long or short.' },
    { file: 'ontology/rules/what-now.yaml', what: 'Which letters are never sent but talked about.' },
    { file: 'documents/how-we-explain-letters.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
    { file: 'workflows/explain.yaml', what: 'Which doctors read the letters, and how long they have.' },
  ],
  'bill-check': [
    { file: 'ontology/rules/fee-of.yaml', what: 'Your fee list. The codes and the prices in it are made up. Each line has its price and how often it is possible on one day.' },
    { file: 'documents/fee-list.md', what: 'The same list for people to read.' },
    { file: 'ontology/rules/what-now.yaml', what: 'Up to which difference nobody asks. It is 0 euros here.' },
    { file: 'agents/question-writer.yaml', what: 'How you write to a practice.' },
  ],
  'order-supplies': [
    { file: 'ontology/rules/how-many.yaml', what: 'For how many weeks you want to have things in stock. It is the time of the delivery and three weeks here.' },
    { file: 'ontology/rules/who-agrees.yaml', what: 'From which amount on a person has to agree. It is 500 euros here.' },
    { file: 'documents/how-we-order.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
    { file: 'workflows/weekly-order.yaml', what: 'The stock list comes in by hand or from your system. The prices in the tests are made up.' },
  ],
  'machine-stop': [
    { file: 'documents/press-manual.md', what: 'Your own manuals. The one in the project is made up. A few hundred pages belong into a knowledge base.' },
    { file: 'documents/earlier-stops.md', what: 'Your own notes. The more of them there are the better the proposals get.' },
    { file: 'ontology/rules/who-does-it.yaml', what: 'What an operator may do alone in your company. Let the person for safety at work read this table.' },
    { file: 'workflows/stop.yaml', what: 'Who is called, and after how many minutes the next one hears of it.' },
  ],
  'bad-parts': [
    { file: 'ontology/rules/how-bad.yaml', what: 'How fast you answer, and what makes a complaint serious. The hours of your contracts with customers belong here.' },
    { file: 'agents/first-answer.yaml', what: 'What you promise in a first answer. Here it admits nothing and promises only a day.' },
    { file: 'documents/how-we-answer-quality.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
    { file: 'workflows/bad-parts.yaml', what: 'Who stops a delivery, and who reads the answer.' },
  ],
  'order-parts': [
    { file: 'ontology/rules/when-to-order.yaml', what: 'How many days you want to be on the safe side, and for how many days you order. It is 5 days and 30 days here.' },
    { file: 'ontology/rules/who-agrees.yaml', what: 'From which amount on a buyer agrees. It is 2000 euros here.' },
    { file: 'documents/how-we-order-parts.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
    { file: 'workflows/order-parts.yaml', what: 'Where the stock list comes from. It can come by hand, from a file or from your system each morning.' },
  ],
  'shift-handover': [
    { file: 'agents/note-sorter.yaml', what: 'What counts as dangerous in your company.' },
    { file: 'agents/page-writer.yaml', what: 'The order and the words of your handover page, and its language.' },
    { file: 'ontology/rules/what-first.yaml', what: 'When somebody has to clear something up before the page goes on.' },
    { file: 'documents/how-we-hand-over.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
  ],
  'open-invoice': [
    { file: 'connections.yaml', what: 'Your finance system in the place of the made-up one. Only reading an invoice is needed.' },
    { file: 'ontology/rules/which-reminder.yaml', what: 'After how many days a reminder goes out, and how many there are. Here they go out after 7, 21 and 35 days.' },
    { file: 'documents/how-we-remind.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
    { file: 'agents/reminder-writer.yaml', what: 'How your company writes to its customers.' },
    { file: 'workflows/reminder.yaml', what: 'When it runs. It can run each morning for every invoice that is open.' },
  ],
  'goods-back': [
    { file: 'connections.yaml', what: 'Your shop or finance system in the place of the made-up one.' },
    { file: 'ontology/rules/how-much-back.yaml', what: 'How long somebody may send goods back, and how much a used one is worth. It is 30 days and half of the price here.' },
    { file: 'ontology/actions/pay-back.yaml', what: 'From which amount on a person says yes, and how much may be paid back in one day.' },
    { file: 'documents/how-we-take-back.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
    { file: 'agents/answer-writer.yaml', what: 'How your shop writes to its customers.' },
  ],
  'product-text': [
    { file: 'agents/text-writer.yaml', what: 'How your shop sounds. Two or three texts that you like help a lot.' },
    { file: 'ontology/rules/text-is-right.yaml', what: 'The words that you do not want, and how long a text may be. Here it has 40 to 900 characters, which stand in the words of the table too, and the agent that writes is told at most 800.' },
    { file: 'documents/how-we-write.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
    { file: 'workflows/product-text.yaml', what: 'Who reads the texts, and where they go afterwards.' },
  ],
  'answer-review': [
    { file: 'ontology/rules/who-looks.yaml', what: 'Which reviews a person reads first. Here it is every one with 3 stars or fewer.' },
    { file: 'agents/answer-writer.yaml', what: 'How your shop sounds in public, and where somebody can reach you. The address in it is made up.' },
    { file: 'documents/how-we-answer-reviews.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
    { file: 'workflows/review.yaml', what: 'Where the reviews come from, and who reads the drafts.' },
  ],
  'application-complete': [
    { file: 'ontology/rules/what-is-needed.yaml', what: 'Which papers each kind of application needs. The three kinds in the project are made up.' },
    { file: 'documents/what-applications-need.md', what: 'Your own list, with the paragraph of the law. The rules name this text as their source.' },
    { file: 'agents/letter-writer.yaml', what: 'The language of the letters. Simple words help everybody.' },
    { file: 'workflows/application.yaml', what: 'Until when somebody may send what is missing. It is 4 weeks here.' },
  ],
  'citizen-questions': [
    { file: 'documents/moving-house.md', what: 'Your own texts for citizens. The three in the project are made up. Many of them belong into a knowledge base.' },
    { file: 'documents/passports.md', what: 'Your own prices and times. Nobody should read those of this project.' },
    { file: 'agents/answer-finder.yaml', what: 'How your office speaks, and what it never answers.' },
    { file: 'ontology/rules/who-answers.yaml', what: 'Which questions always go to an official.' },
  ],
  'street-damage': [
    { file: 'connections.yaml', what: 'The system in which your workshop has its orders. The project was made for ServiceNow. For another system the read and the action have to be written again.' },
    { file: 'ontology/rules/how-fast.yaml', what: 'How fast somebody has to go there. The hours in the project are made up.' },
    { file: 'ontology/actions/open-order.yaml', what: 'How many orders the project may open in one day. It is 200 here.' },
    { file: 'documents/damage-in-the-street.md', what: 'Your own words for these rules, because the rules name this text as their source.' },
  ],
  'office-documents': [
    { file: 'ontology/rules/until-when.yaml', what: 'The time that your law gives you. Here it is one month, and two months when somebody else has to be asked.' },
    { file: 'ontology/rules/what-speaks-against.yaml', what: 'What your law protects. Read this table with your lawyer.' },
    { file: 'documents/right-to-documents.md', what: 'Your own law with its paragraphs. The rules name this text as their source.' },
    { file: 'workflows/documents.yaml', what: 'Where the list of your documents comes from.' },
  ],
}
export default WHAT_TO_CHANGE
