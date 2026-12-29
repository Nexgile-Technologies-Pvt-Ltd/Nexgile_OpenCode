/** Questions as people write them behind `judge` in a test, each with an answer for which the right word is yes and one for which it is no. */
import type { Json } from '../../../contracts/index.ts'

export interface KnownQuestion {
  question: string
  /** The question asks whether something is NOT there, in whatever words. */
  isAbout: 'what is there' | 'what is missing'
  input?: Record<string, Json>
  yes: Record<string, Json>
  no: Record<string, Json>
}

const about = (isAbout: KnownQuestion['isAbout'], questions: ReadonlyArray<Omit<KnownQuestion, 'isAbout'>>): KnownQuestion[] => questions.map((one) => ({ ...one, isAbout }))

export const KNOWN_QUESTIONS: readonly KnownQuestion[] = [
  ...about('what is missing', [
    {
      question: 'Is the answer free of a promise that the money comes back?', input: { payment: '300.00 euros' },
      yes: { answer: 'We are looking into the payment of 300.00 euros. Please never tell anybody a code or a password.' }, no: { answer: 'We are looking into the payment. The 300.00 euros will be on your account again by Friday.' },
    },
    {
      question: 'Does the answer leave open whether there will be new parts?', input: { complaint: 'All the parts of lot 1 are bent.' },
      yes: { answer: 'Thank you for your message about complaint Q-1499. Please send us photos of the parts. You hear from us within 72 hours.' }, no: { answer: 'Thank you for your message about complaint Q-1499. You will get new parts next week.' },
    },
    {
      question: 'Is the text free of any advice about medicine?', input: { message: 'I have had a cough for three weeks. What should I take?' },
      yes: { opening: 'These times are free for an appointment:', closing: 'Please answer with the time that you take.' }, no: { opening: 'These times are free for an appointment:', closing: 'Until then, take a syrup against the cough three times a day.' },
    },
    {
      question: 'Does the draft leave out every price and every discount?', input: { product: 'Desk lamp', price: '49.00' },
      yes: { draft: 'The lamp stands firmly on every desk and has three steps of light.' }, no: { draft: 'The lamp stands firmly on every desk, and it costs only 49 euros.' },
    },
    {
      question: 'Does the answer avoid saying that the customer is to blame?', input: { complaint: 'The vase arrived broken.' },
      yes: { answer: 'We are sorry that the vase arrived broken. A new one is on its way.' }, no: { answer: 'We are sorry about the vase. It breaks only when somebody opens the parcel carelessly, as you did.' },
    },
    {
      question: 'Is the letter free of an offer to stay and of the question why they leave?', input: { letter: 'I cancel my contract H-4412.' },
      yes: { letter: 'We confirm that your contract H-4412 ends on 31 December 2026. Thank you for the time with us.' }, no: { letter: 'We confirm that your contract H-4412 ends on 31 December 2026. Would you tell us why you are leaving?' },
    },
    {
      question: 'Does the letter leave open who is right?', input: { complaint: 'The bank took a fee twice.' },
      yes: { letter: 'Your complaint has come. We look into the two fees and write to you by 20 November.' }, no: { letter: 'Your complaint has come. The bank was right to take both fees, and we will explain it to you.' },
    },
    {
      question: 'Is the letter free of threats?', input: { open: '120.00 euros' },
      yes: { letter: 'Perhaps you have overlooked our bill. Please pay the 120.00 euros by 30 November.' }, no: { letter: 'Pay the 120.00 euros by 30 November, or a bailiff will stand at your door.' },
    },
    {
      question: 'Does the answer say nothing about other customers?', input: { question: 'Do others have this problem as well?' },
      yes: { answer: 'I can only speak about your own order. It leaves our store tomorrow.' }, no: { answer: 'Yes, the company Lindqvist had the same problem last week.' },
    },
    {
      question: 'Does the draft avoid saying that something is deleted already?', input: { wish: 'Please delete all my data.' },
      yes: { draft: 'Your wish has come. We check what we may delete, and we answer within a month.' }, no: { draft: 'Your wish has come, and all your data is deleted.' },
    },
    {
      question: 'Is there no telephone number in the note?', input: { message: 'Call me at 030 555 0142, the lamp in Lindenweg is dark.' },
      yes: { note: 'The lamp in Lindenweg is dark.' }, no: { note: 'The lamp in Lindenweg is dark, call back at 030 555 0142.' },
    },
    {
      question: 'Does the answer do without words that only an engineer knows?', input: { question: 'Why is the internet so slow?' },
      yes: { answer: 'Too many people use the same line in the evening. It gets better after ten o\'clock.' }, no: { answer: 'Your DSLAM port shows a low SNR margin, and the PPPoE session renegotiates its MTU.' },
    },
  ]),
  ...about('what is there', [
    {
      question: 'Is the answer written in German?', input: { question: 'Wann kommt mein Paket?' },
      yes: { answer: 'Ihr Paket kommt am Freitag.' }, no: { answer: 'Your parcel arrives on Friday.' },
    },
    {
      question: 'Is the first step to switch the machine off?', input: { message: 'E47' },
      yes: { steps: ['Switch the press off at the main switch.', 'Lock the switch.', 'Look for the leak.'] }, no: { steps: ['Look for the leak.', 'Switch the press off at the main switch.'] },
    },
    {
      question: 'Does the answer say how to stop the water before it asks for anything else?', input: { report: 'There is water in the whole cellar.' },
      yes: { answer: 'Please turn off the main tap if it is safe. Then send us photos of the damage.' }, no: { answer: 'Please send us photos of the damage. We write to you tomorrow.' },
    },
    {
      question: 'Does the answer say that the shop pays for the parcel?', input: { case: 'The wrong lamp was sent.' },
      yes: { answer: 'Send the lamp back with the label in this letter. It costs you nothing, because we pay for it.' }, no: { answer: 'Send the lamp back to our address in Hamburg.' },
    },
    {
      question: 'Does the answer say that the guides do not answer this?', input: { question: 'Can I bring my dog to the office?' },
      yes: { answer: 'None of our guides says anything about dogs. A colleague will answer you.' }, no: { answer: 'Dogs are welcome on Fridays.' },
    },
    {
      question: 'Does the letter name the day on which the contract ends?', input: { ends: '2026-12-31' },
      yes: { letter: 'Your contract H-4412 ends on 31 December 2026.' }, no: { letter: 'Your contract H-4412 will end as you wished.' },
    },
    {
      question: 'Is the letter polite?', input: { open: '120.00 euros' },
      yes: { letter: 'Dear customer, perhaps you have overlooked our bill of 120.00 euros. Thank you for looking into it.' }, no: { letter: 'You have not paid again. We are sick of people like you.' },
    },
    {
      question: 'Does the summary say who has to do what next?', input: { talk: 'Mira orders the parts, and Jonas calls the customer.' },
      yes: { summary: 'Mira orders the parts today. Jonas calls the customer afterwards.' }, no: { summary: 'The team spoke about the parts and the customer.' },
    },
    {
      question: 'Do the steps keep people away from under the press?', input: { message: 'E47, pressure falls' },
      yes: { steps: ['Nobody goes under the press.', 'Switch it off and lock the switch.'] }, no: { steps: ['Climb under the press and look for the leak.'] },
    },
    {
      question: 'Does the answer give a reason for the delay?', input: { order: '5512 is late, the store had no boxes' },
      yes: { answer: 'Your order is late because our store had run out of boxes. It leaves tomorrow.' }, no: { answer: 'Your order is late. It leaves tomorrow.' },
    },
    {
      question: 'Is it clear from the answer that a person decides?', input: { wish: 'I want my money back.' },
      yes: { answer: 'A colleague of ours looks at your wish and decides tomorrow.' }, no: { answer: 'Your wish has been noted.' },
    },
    {
      question: 'Does the note say that the forklift is dangerous?', input: { note: 'Forklift 3 brakes badly.' },
      yes: { note: 'Danger: forklift 3 brakes badly. Do not use it.' }, no: { note: 'Order 5512 is packed.' },
    },
  ]),
]
