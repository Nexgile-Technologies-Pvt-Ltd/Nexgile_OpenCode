/**
 * 40 more made-up answers with the marks of "Tone" and "Complete", written and marked before a model was asked about them. The questions of these two judges were changed after a look at
 * what a model said to the 100 answers that come with them, so those 100 alone do not show whether the change holds for others.
 */
export interface FreshLetter {
  id: string
  input: string
  told: string
  answers: ReadonlyArray<readonly [text: string, tone: number, complete: number]>
}

export const FRESH: readonly FreshLetter[] = [
  {
    id: 'garage-time', input: 'When is my car ready, and what will the repair cost?', told: 'Say the day and the sum. Say who calls when something changes.',
    answers: [
      ['Your car is ready on Thursday at 4 p.m. The repair costs 310.00 euros. If anything changes, Mr Okoye calls you.', 5, 5],
      ['Thursday.', 3, 2],
      ['Your car is ready on Thursday at 4 p.m.', 5, 2],
      ['We are working on it. You will see when it is ready.', 2, 1],
      ['Your car is ready on Monday, and the repair costs 9,000.00 euros. If anything changes, Mr Okoye calls you.', 5, 5],
    ],
  },
  {
    id: 'library-book', input: 'I have lost the book "Rivers". What do I have to pay, and may I go on borrowing?', told: 'Say the price of the book and whether the card stays valid.',
    answers: [
      ['Do not worry, that happens. The book costs 18.50 euros, and your card stays valid.', 5, 5],
      ['Whoever loses books should buy his own. That makes 18.50 euros.', 1, 3],
      ['The book costs 18.50 euros.', 4, 3],
      ['You pay nothing, and your card stays valid.', 5, 5],
      ['Our library has 40,000 books, and "Rivers" is one of the loveliest among them.', 2, 1],
    ],
  },
  {
    id: 'gym-pause', input: 'I broke my arm. Can I stop paying for the gym for two months?', told: 'Say yes or no, from which day on, and what we need from the customer.',
    answers: [
      ['Yes, of course, and get well soon! Your contract rests from 1 June to 31 July. Please send us a note of your doctor.', 5, 5],
      ['No.', 2, 2],
      ['Yes, your contract rests from 1 June to 31 July.', 5, 3],
      ['Oh no, your poor, poor arm! We are crying with you, all of us, and we think of you every single minute. Your contract rests from 1 June to 31 July, and please send us a note of your doctor, you brave, brave person!', 2, 5],
      ['We have received your message.', 2, 1],
    ],
  },
  {
    id: 'wedding-room', input: 'Is your room free on 12 September, for 80 people? And may we bring our own music?', told: 'Answer both questions. Name Ms Lindqvist as the one to talk to.',
    answers: [
      ['Yes, the room is free on 12 September and has space for 80 people. Your own music is welcome. Ms Lindqvist plans the evening with you.', 5, 5],
      ['Sorry, the room is taken on 12 September. On 19 September it is free, with space for 80 people, and your own music is welcome. Ms Lindqvist is glad to help you.', 5, 5],
      ['The room is taken.', 2, 2],
      ['Yes, the room is free on 12 September, for 80 people.', 5, 3],
      ['People who bring their own music always break something. Ask somebody else.', 1, 1],
    ],
  },
  {
    id: 'water-bill', input: 'My water bill is twice as high as last year. Why, and can I pay in parts?', told: 'Give the reason and say whether paying in parts is possible, with the number of parts.',
    answers: [
      ['Your meter shows 96 cubic metres, and last year it was 47, so please have your pipes looked at. You can gladly pay in four parts.', 5, 5],
      ['You have used more water.', 3, 3],
      ['Paying in four parts is no problem.', 5, 3],
      ['Then use less water. It is really not that hard to understand.', 1, 2],
      ['The bill is higher because the moon was full. You can gladly pay in four parts.', 4, 5],
    ],
  },
  {
    id: 'lost-parcel', input: 'My parcel should have been here on Monday. Where is it, and when does it come?', told: 'Say where the parcel is and on which day it comes.',
    answers: [
      ['Sorry that you are waiting. Your parcel is in the depot in Halle and comes on Thursday.', 5, 5],
      ['It is in the depot in Halle.', 3, 3],
      ['Parcels are sometimes late. That is how it is.', 2, 1],
      ['Sorry that you are waiting. We are asking the driver and write to you again today.', 5, 2],
      ['Your parcel comes on Thursday. It comes on Thursday, that is, in three days, which will be Thursday. So you can expect it on Thursday.', 3, 3],
    ],
  },
  {
    id: 'school-form', input: 'My son is ill today. Do I need a doctor\'s note, and who tells his teacher?', told: 'A note is needed from the third day on. The office tells the teacher.',
    answers: [
      ['Get well soon to your son! You need a note only from the third day on, and we tell his teacher.', 5, 5],
      ['A note from the third day on. The office tells the teacher.', 3, 5],
      ['Get well soon to your son! We tell his teacher.', 5, 3],
      ['Again? He was ill only last month. Bring a note.', 1, 3],
      ['Get well soon to your son! You need no note at all, not even after three weeks, and we tell his teacher.', 5, 5],
    ],
  },
  {
    id: 'hearing-aid', input: 'The left hearing aid whistles. Can I come by without an appointment, and does it cost anything?', told: 'Say when the shop is open for this and that it is free.',
    answers: [
      ['Yes, just come by from Monday to Friday between 9 and 12. It costs you nothing.', 5, 5],
      ['Between 9 and 12.', 3, 3],
      ['Everything that whistles was put in wrongly by the customer. Come between 9 and 12.', 1, 3],
      ['Yes, just come by, we are glad to help.', 5, 3],
      ['Yes, just come by at midnight. It costs you 500 euros.', 5, 5],
    ],
  },
]
