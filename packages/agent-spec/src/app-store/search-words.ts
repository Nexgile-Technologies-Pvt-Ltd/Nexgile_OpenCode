/**
 * The words with which people look for a ready project (LIB-4) when they do not know its title: what is wrong, what they call it, and what they hold in their hands. Together with the
 * title and the description. A page loads this together with the summaries.
 */
import type { ReadyId } from './ready.ts'

const SEARCH_WORDS: Readonly<Record<ReadyId, string>> = {
  'help-answers': 'faq question support chat help desk manual knowledge service customers ask website',
  supervisor: 'complaint complain unhappy angry sorry compensation money voucher customer goodwill credit',
  handover: 'front desk reception mail inbox forward finance customer message transfer hand on',
  enquiries: 'lead leads request interested prospect buy sales inbox new customers',
  offer: 'quote quotation price discount proposal sell order estimate',
  'prepare-visit': 'meeting appointment customer trip travel route drive car train map directions address who will be there company research sales call google maps linkedin apollo crm',
  'leave-request': 'holiday vacation absence days off sick sickness ill illness parental time away employee staff approve',
  'fixed-flow': 'refund money back return pay back letter customer invoice',
  'side-by-side': 'refund claims many batch daily list at the same time money back',
  'maker-reviewer': 'iban bank account fraud change vendor supplier payment four eyes',
  expenses: 'receipt receipts travel trip hotel costs reimburse reimbursement money business journey',
  'help-desk': 'chat chatbot ask question it help desk teams laptop phone lost stolen printer wifi vpn network password forgot guide knowledge base new device',
  'it-tickets': 'incident ticket helpdesk service desk password forgot laptop printer computer broken priority urgent servicenow',
  'late-delivery': 'delay delayed supplier part missing shipment production planner late waiting not arrived',
  'contract-check': 'agreement clause clauses legal lawyer sign review terms liability nda',
  'data-request': 'gdpr privacy personal data delete access request dsar right to be forgotten',
  'new-customer': 'onboarding open account kyc know your customer sanctions identity passport welcome bank client register',
  'loan-papers': 'credit loan mortgage application documents papers payslip income lend borrow money',
  'unknown-payment': 'fraud card stolen dispute chargeback transaction do not recognise recognize unauthorised lost block',
  'bank-complaint': 'complaint complain unhappy fees angry ombudsman bank answer deadline',
  'incoming-claims': 'claim claims damage insurance report photos water pipe burst leak flood fire storm hail theft stolen burglary window kitchen home house accident sort triage register',
  'car-claim': 'claim claims car accident garage repair bill vehicle workshop crash estimate',
  'contract-answers': 'policy cover covered insured question contract customer asks what is included',
  'cancel-contract': 'cancel cancellation terminate end quit leave policy notice contract',
  appointment: 'doctor practice booking book time slot calendar visit patient reschedule urgent',
  'plain-letter': 'doctor letter findings report understand simple language patient explain medical translate',
  'bill-check': 'medical bill invoice doctor hospital wrong fee code check health insurance refund',
  'order-supplies': 'stock ward gloves masks material order buy reorder hospital practice nurse running out',
  'machine-stop': 'machine down downtime error fault broken stop maintenance repair mechanic log manual breakdown',
  'bad-parts': 'quality defect defective complaint faulty broken wrong parts delivery customer scrap returns',
  'order-parts': 'stock inventory reorder purchase buy supplier parts missing shortage running out spare',
  'shift-handover': 'shift change notes next team night open tasks safety report hand over',
  'open-invoice': 'reminder dunning unpaid overdue not paid payment late debt collect money owe owes invoice',
  'goods-back': 'return returns refund send back money back exchange parcel warehouse wrong size',
  'product-text': 'description copy content marketing catalogue seo write article shop website text',
  'answer-review': 'rating stars feedback comment reviews public reply social google customer opinion',
  'application-complete': 'form missing papers documents permit licence license citizen incomplete parking housing benefit apply',
  'citizen-questions': 'faq question passport opening hours office town city hall resident website ask',
  'street-damage': 'pothole hole road lamp light tree rubbish broken bench citizen report repair street',
  'office-documents': 'freedom of information foi transparency archive records request files access documents',
}
export default SEARCH_WORDS
