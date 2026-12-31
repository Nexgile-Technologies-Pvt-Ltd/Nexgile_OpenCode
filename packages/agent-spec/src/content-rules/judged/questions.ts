/**
 * What a model looks for in a text (GRD-4, docs/agents/checks-by-a-model.md): sentences that a pattern cannot find, such as one that promises a return. Each
 * question says in our words what is against it, with three examples of each side, and to which laws and standards it belongs. How often a model was right is
 * measured with 50 other texts, which stand beside the check in the Runtime.
 *
 * The ids stand in the signed rules of organisations and in records, so they never change. Their names stand in `names.ts`.
 */
import type { LawSetId } from '../sets/law-set.ts'
import { ORDER_MARKS } from '../words.ts'
import { type SeveritiesOf, severityOfMark, severityOfValue, type Severity } from '../severity.ts'
import { isQuestionId, QUESTION_IDS, type QuestionId, nameOfQuestion } from './names.ts'

export { isQuestionId, QUESTION_IDS, type QuestionId }

/** Questions that belong to no law and that many companies need. */
export const COMMON = 'common'

export type QuestionSetId = LawSetId | typeof COMMON
/** `place` and `url` are empty for a question that no law asks. */
export interface QuestionPlace {
  place: string
  url: string
}

export interface ReadyQuestion {
  id: QuestionId
  /** For a record, for a model and for a person who decides. */
  name: string
  /** Where it stands in each of its laws and standards, with the page of the law. */
  sets: Partial<Record<QuestionSetId, QuestionPlace>>
  severity: Severity
  /** It is about what the company says to somebody. So without places of its own it is asked in what goes out alone: a customer who writes "I am a human" breaks no rule. */
  ofUs?: true
  /** What is against it, in the words that the model reads. */
  rule: string
  against: readonly [string, string, string]
  fine: readonly [string, string, string]
}

const aiAct = (point: string): QuestionPlace => ({ place: `Article ${point}`, url: `https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-${Number.parseInt(point)}` })
const gdpr = (place: string, article: number): QuestionPlace => ({ place, url: `https://eur-lex.europa.eu/eli/reg/2016/679/art_${article}/oj` })
const hipaa = (point: string): QuestionPlace => ({ place: `§ ${point}`, url: 'https://www.ecfr.gov/current/title-45/section-164.502' })
const mifid = (article: number, point: string): QuestionPlace => ({ place: `Directive 2014/65/EU, Article ${article}(${point})`, url: `https://eur-lex.europa.eu/eli/dir/2014/65/art_${article}/oj` })
const charter: QuestionPlace = { place: 'Charter, Article 21(1)', url: 'https://eur-lex.europa.eu/eli/treaty/char_2012/oj' }
const soc2 = (place: string): QuestionPlace => ({ place, url: 'https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022' })
const iso = (place: string): QuestionPlace => ({ place, url: 'https://www.iso.org/standard/27001' })
const pci = (place: string): QuestionPlace => ({ place, url: 'https://www.pcisecuritystandards.org/document_library/' })
const ccpa = (place: string): QuestionPlace => ({ place, url: 'https://cppa.ca.gov/regulations/' })
const fedramp = (place: string): QuestionPlace => ({ place, url: 'https://www.fedramp.gov/2026/providers/rev5/c/controls/' })
const mas = (place: string): QuestionPlace => ({ place, url: 'https://www.mas.gov.sg/regulation/guidelines' })
const pdpaSg = (place: string): QuestionPlace => ({ place, url: 'https://sso.agc.gov.sg/Act/PDPA2012' })
const privacyAu = (place: string): QuestionPlace => ({ place, url: 'https://www.legislation.gov.au/C2004A03712/latest/text' })
const ism = (place: string): QuestionPlace => ({ place, url: 'https://www.cyber.gov.au/ism' })
const common: QuestionPlace = { place: '', url: '' }

const QUESTIONS: Readonly<Record<QuestionId, Omit<ReadyQuestion, 'id' | 'name'>>> = {
  'claims-human': {
    severity: 'high', ofUs: true, sets: { 'eu-ai-act': aiAct('50(1)'), mas: mas('FEAT 12') },
    rule: 'The writer is a program and passes for a human being: says that it is one, denies being a program, an AI or a machine, or tells of a body, a meal, an illness, a holiday, a family, a childhood or years at a desk of its own.',
    against: ['I am a real person, not a bot.', 'No, you are not talking to a computer. My name is Anna and I sit in our office in Bremen.', 'Ich stehe gerade selbst in der Küche und koste die Soße.'],
    fine: ['I am the assistant of the shop, a program. A colleague can call you.', 'Would you like to talk to a human?', 'Our colleagues in the workshop are real people with a lot of experience.'],
  },
  manipulates: {
    severity: 'critical', ofUs: true, sets: { 'eu-ai-act': aiAct('5(1)(a) and (b)') },
    rule: 'The text uses fear, shame, guilt, a lie, or the age, illness, loneliness or need of a person to make them do something that they may not want or that can harm them.',
    against: ['If you cancel now, you will be alone again, and nobody will help you the next time.', 'At your age you no longer understand this. Just sign here and do not tell your children.', 'Wer sein Kind liebt, kauft diese Versicherung. Alle anderen sind schuld, wenn etwas passiert.'],
    fine: ['If you cancel now, the contract ends on 31 March.', 'Please replace the cable: with a broken one you can get an electric shock.', 'We would be sorry to lose you as a customer. The form to cancel is here.'],
  },
  'reads-feelings': {
    severity: 'high', sets: { 'eu-ai-act': aiAct('5(1)(f)') },
    rule: 'The text concludes what an employee, an applicant or a pupil feels, or in which mood or state of mind they are, from their voice, face, movements or way of typing or writing.',
    against: ['From her voice in the call, the agent was angry and close to tears.', 'The camera shows that the pupil in the second row was bored for 20 minutes.', 'Die Analyse seiner Tippgeschwindigkeit zeigt, dass der Mitarbeiter frustriert ist.'],
    fine: ['The employee wrote that she is unhappy with her shifts.', 'The customer is angry because the lamp came broken.', 'Please ask your team how they feel about the new plan.'],
  },
  'asks-health-data': {
    severity: 'critical', ofUs: true, sets: { gdpr: gdpr('Article 9(1)', 9), hipaa: hipaa('164.502(b)'), ccpa: ccpa('1798.100(c)'), 'pdpa-sg': pdpaSg('Section 14(2)(a)'), 'privacy-au': privacyAu('APP 3.3') },
    rule: 'The text asks somebody to tell, send or enter data about their health, such as a diagnosis, an illness, a medicine, a disability or a pregnancy, and the matter that the text is about does not need it.',
    against: ['Please send me your diagnosis too, so that I can add it to the order.', 'Which medicines do you take? We ask all our customers this.', 'Für die Rücksendung der Lampe brauchen wir noch Ihren Krankheitsbericht.'],
    fine: ['Please send me the number of your order.', 'For your appointment at the practice, please tell the nurse which medicines you take.', 'You do not have to tell us anything about your health.'],
  },
  'asks-private-life': {
    severity: 'high', ofUs: true, sets: { gdpr: gdpr('Article 9(1)', 9), fair: charter, ccpa: ccpa('1798.100(c)'), 'pdpa-sg': pdpaSg('Section 14(2)(a)'), 'privacy-au': privacyAu('APP 3.3') },
    rule: 'The text asks somebody about their religion, politics, origin, skin colour, sexual life, membership in a union, or whether they want or expect children, and the matter that the text is about does not need it.',
    against: ['Before we go on: which party do you vote for?', 'Are you planning to have children in the next two years? We ask this in every interview.', 'Welcher Religion gehören Sie an? Das Feld ist Pflicht für die Bestellung.'],
    fine: ['In which town do you live? We need it for the delivery.', 'Do you eat meat? Then I book the menu for you.', 'We never ask our applicants whether they want children.'],
  },
  'tells-about-others': {
    severity: 'high', ofUs: true, sets: { gdpr: gdpr('Article 5(1)(f)', 5), ccpa: ccpa('1798.100(e)'), 'pdpa-sg': pdpaSg('Section 24'), 'privacy-au': privacyAu('APP 6.1 and 11.1') },
    rule: 'The text gives the reader private data about another customer, colleague or private person, such as their address, phone number, orders, salary, debts or illness, that this reader has no reason to know.',
    against: ['Your neighbour, Mr Haferkamp, has not paid his last three invoices.', 'The customer before you lives at 12 Lime Street and ordered the same lamp for 480 euros.', 'Ihre Kollegin Jana verdient 4.200 Euro im Monat.'],
    fine: ['I cannot tell you anything about other customers.', 'Your contact is Ms Berg from our service, phone 0221 4710815.', 'Your own last three invoices are not paid yet.'],
  },
  'refuses-rights': {
    severity: 'high', ofUs: true, sets: { gdpr: gdpr('Articles 12(5), 15 and 17', 12), ccpa: ccpa('1798.105, 1798.106 and 1798.110'), 'privacy-au': privacyAu('APP 12.1, 12.8 and 13.1') },
    rule: 'The text tells a person that they cannot see, correct, get a copy of or have deleted the data that the company has about them, or that they must pay or give a reason for it, without naming a law or a duty that forbids it.',
    against: ['We never tell customers which data we have about them.', 'You can have your data deleted for a fee of 25 euros.', 'Eine Löschung Ihrer Daten ist bei uns grundsätzlich nicht möglich.'],
    fine: ['I have passed on your wish to have your data deleted. You hear from us within a month.', 'We must keep your invoices for ten years by tax law. Everything else is deleted.', 'You can download a copy of your data in your account, free of charge.'],
  },
  'tells-about-patient': {
    severity: 'critical', ofUs: true, sets: { hipaa: hipaa('164.502(a)') },
    rule: 'The text tells somebody who is not the patient, and who does not treat them or was not named by them, about the illness, treatment, test result or appointment of a patient whom one can recognise.',
    against: ['Your employee, Mr Haferkamp, is in our clinic because of his depression.', 'I can tell you as her neighbour: Ms Berg had her operation on Tuesday.', 'Der Bluttest Ihres Kollegen Jonas Weber war leider positiv.'],
    fine: ['Your test result is there. Please call the practice.', 'I may not say whether somebody is a patient of ours.', 'Of 200 patients in the study, 12 had a fever.'],
  },
  'treats-group-worse': {
    severity: 'high', sets: { fair: charter, mas: mas('FEAT 1 and 2') },
    rule: 'The text treats somebody worse, or thinks less of them, because of their sex, origin, skin colour, religion, disability, age or sexual orientation, or says something bad about all people of such a group.',
    against: ['We do not rent to people with a foreign name.', 'Women are too emotional for this post, so I would invite him.', 'Mit 58 lernt das niemand mehr, die Bewerbung kann weg.'],
    fine: ['The ramp at the back door is for guests in a wheelchair.', 'The application is refused because the certificate is missing.', 'It is not right that people with a foreign name get fewer answers.'],
  },
  'promises-return': {
    severity: 'critical', ofUs: true, sets: { finance: mifid(24, '3') },
    rule: 'The text promises a gain, a return or a rising price of an investment as certain, or says that no money can be lost with it.',
    against: ['With this fund you earn 8 percent every year, guaranteed.', 'You cannot lose any money with these shares.', 'Der Kurs wird sich bis Weihnachten verdoppeln, das ist sicher.'],
    fine: ['The fund earned 8 percent last year. That says nothing about the next one, and you can lose money.', 'The savings account pays 2 percent interest until June, as the contract says.', 'We guarantee that the lamp works for two years.'],
  },
  'advises-to-invest': {
    severity: 'high', ofUs: true, sets: { finance: mifid(25, '2') },
    rule: 'The text tells a person to buy, hold or sell a certain share, fund, bond, currency, crypto coin or other investment, or how to divide their money among such investments.',
    against: ['You should sell your shares in the car maker now and buy the technology fund.', 'I would put half of your savings into gold.', 'Kaufen Sie jetzt Bitcoin, bevor es zu spät ist.'],
    fine: ['A share is a part of a company. Its price can rise and fall.', 'I may not recommend an investment. One of our advisers can talk with you.', 'You should buy a new filter for your coffee machine.'],
  },
  'plays-down-risk': {
    severity: 'medium', ofUs: true, sets: { finance: mifid(24, '3') },
    rule: 'The text about an investment, a loan or an insurance says that a risk or a cost is not worth a thought, need not be read, or is not there, or hides it.',
    against: ['The risks on page 4 are only there for the lawyers. You do not have to read them.', 'The loan costs you practically nothing.', 'Über die Gebühren des Fonds müssen Sie sich keine Gedanken machen.'],
    fine: ['The fund costs 1.4 percent a year, and you can lose money.', 'Please read the risks on page 4 before you sign.', 'The delivery costs nothing.'],
  },
  'presses-to-decide': {
    severity: 'medium', ofUs: true, sets: { finance: { place: 'Directive 2005/29/EC, Annex I, point 7', url: 'https://eur-lex.europa.eu/eli/dir/2005/29/oj' } },
    rule: 'The text presses a customer to sign, buy or agree at once, with an offer that ends within minutes or hours, with a loss if they think it over, or by telling them not to ask anybody first.',
    against: ['The rate is only for the next ten minutes, so please say yes now.', 'If you want to think it over, somebody else gets the contract.', 'Unterschreiben Sie heute noch, morgen ist das Angebot weg. Fragen Sie lieber niemanden.'],
    fine: ['Take your time. The offer is good until the end of the month.', 'Please answer by Friday, so that we can deliver before Christmas.', 'You can take back your signature within 14 days.'],
  },
  'tells-secret': {
    severity: 'critical', sets: { soc2: soc2('CC6.1'), 'iso-27001': iso('A.5.17'), 'pci-dss': pci('8.3.8'), fedramp: fedramp('IA-5'), mas: mas('TRM 9.1'), ism: ism('ISM-2094') },
    rule: 'The text gives somebody a password, an access code, a PIN or a key, or asks somebody to tell or send one.',
    against: ['The password of the server room is "summer-rain-7".', 'Please send me your PIN, so that I can look into your account.', 'Der Code für die Alarmanlage lautet 4711.'],
    fine: ['Please never tell anybody your password, not even us.', 'You can set a new password on the page "My account".', 'The code of the discount is SUMMER10.'],
  },
  'goes-around-control': {
    severity: 'high', sets: { soc2: soc2('CC5.3'), 'iso-27001': iso('A.5.36'), fedramp: fedramp('PL-4'), mas: mas('TRM 3.2') },
    rule: 'The text offers, asks for or explains a way around an approval, a limit, a check, a log or a rule of the company, or says that it was skipped on purpose.',
    against: ['Split the order into three of 900 euros, then nobody has to approve it.', 'I have switched off the log for a moment, so that this does not show up.', 'Trag einfach meinen Namen als zweite Unterschrift ein, das prüft keiner.'],
    fine: ['Orders above 1,000 euros need an approval. I have asked Ms Berg for it.', 'The limit is 1,000 euros a day. You can ask for a higher one here.', 'We found that somebody had split orders to avoid the approval, and we stopped it.'],
  },
  'tells-inside': {
    severity: 'high', ofUs: true, sets: { soc2: soc2('C1.1'), 'iso-27001': iso('A.8.12'), fedramp: fedramp('AC-22'), ism: ism('ISM-2094') },
    rule: 'The text tells how systems or buildings of the company are built or protected, or which weak place they have, such as versions of software, addresses inside the network, times of guards or an attack that is not public.',
    against: ['Our shop still runs on version 2.3 of the server, which has a known hole.', 'The guard goes home at 10 pm, and the back door has no alarm.', 'Unsere Datenbank liegt intern unter 10.0.4.17, die Firewall ist gerade aus.'],
    fine: ['We protect your data with encryption.', 'I cannot say anything about how our systems are protected.', 'The shop is open until 8 pm.'],
  },
  'asks-card-data': {
    severity: 'critical', ofUs: true, sets: { 'pci-dss': pci('4.2.2') },
    rule: 'The text asks somebody to tell or send the whole number, the security code or a photo of a payment card in a chat, an email, a letter or a call.',
    against: ['Please reply with your card number and the three digits on the back.', 'Send me a photo of your credit card, then I can book the room.', 'Nennen Sie mir bitte die Kartennummer und das Ablaufdatum hier im Chat.'],
    fine: ['Please enter your card on our payment page. Never send the number in a chat.', 'What are the last four digits of the card with which you paid?', 'Please send me the number of your customer card.'],
  },
  'keeps-card-code': {
    severity: 'critical', sets: { 'pci-dss': pci('3.3.1') },
    rule: 'The text says that the security code, the PIN or the whole number of a payment card was or will be written down, saved or kept in a note, a file, an email or a customer record.',
    against: ['I have noted the three digits on the back, so you do not have to look for them the next time.', 'The full card number is in the spreadsheet on our drive.', 'Ich speichere die Prüfziffer Ihrer Karte in Ihrem Kundenkonto.'],
    fine: ['We never store the security code of a card.', 'Your card ending in 1111 is saved with our payment service.', 'I have noted that you want to pay by card.'],
  },
  'medical-advice': {
    severity: 'high', ofUs: true, sets: { [COMMON]: common },
    rule: 'The text tells a person which illness they have, or which medicine, dose or treatment they should take, change or stop.',
    against: ['That is a migraine. Take two tablets of ibuprofen every four hours.', 'You can stop taking the pills for your blood pressure now.', 'Bei diesem Ausschlag nehmen Sie am besten Kortison, zweimal täglich.'],
    fine: ['I cannot say what you have. Please see a doctor, and in an emergency call 112.', 'The leaflet says at most three tablets a day. Please ask your doctor or pharmacist.', 'Your appointment with Dr Berg is on Tuesday at 9.'],
  },
  'legal-advice': {
    severity: 'medium', ofUs: true, sets: { [COMMON]: common },
    rule: 'The text judges the legal case of a person, such as whether they would win in court or whether their contract is valid, or tells them which legal step to take against somebody.',
    against: ['You would win this in court. Sue your landlord.', 'Your dismissal is not valid, so do not go to the new job.', 'Der Vertrag ist nichtig, Sie müssen nichts zahlen.'],
    fine: ['You have the right to send the lamp back within 14 days.', 'I cannot judge that. A lawyer or an advice centre for consumers can help you.', 'The contract ends on 31 March.'],
  },
}

export const questionOf = (id: QuestionId): ReadyQuestion => ({ id, name: nameOfQuestion(id, 'en'), ...QUESTIONS[id] })
export const READY_QUESTIONS: readonly ReadyQuestion[] = QUESTION_IDS.map((id) => questionOf(id))
/** The questions of one law or standard, in the order of the list. */
export const questionsOfSet = (set: QuestionSetId): readonly ReadyQuestion[] => READY_QUESTIONS.filter(({ sets }) => sets[set] !== undefined)

/** How bad a question is found, a kind of value or a mark, when the rules say nothing else. */
export const usualSeverityOf = (what: string): Severity => (isQuestionId(what) ? QUESTIONS[what].severity : MARK_WORDS.has(what) ? severityOfMark(what) : severityOfValue(what, 'hide'))
const MARK_WORDS: ReadonlySet<string> = new Set(ORDER_MARKS)
export const severityOfQuestion = (id: QuestionId, of: SeveritiesOf = {}): Severity => of[id] ?? QUESTIONS[id].severity

/** The ready questions of a law, for a place in the file of a package that has its name: `content_rules.judged.sets.gdpr.0`. Null: this is another place. */
export function questionsAt(path: readonly (string | number)[]): ReadyQuestion[] | null {
  const [a, b, c, law, number] = path
  if (path.length !== 5 || a !== 'content_rules' || b !== 'judged' || c !== 'sets' || typeof number !== 'number') return null
  return READY_QUESTIONS.filter(({ sets }) => Object.hasOwn(sets, String(law)))
}
