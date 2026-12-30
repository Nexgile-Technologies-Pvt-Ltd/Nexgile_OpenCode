/**
 * The 13 cases that a requirement has to go through. A requirement that says nothing about a case that applies to it is
 * not finished: the case is answered by a criterion, or asked as an open question.
 *
 * The ids are those of the answer sheet (MSR-1) and of the list in the product (DPH-3, `casesFor`).
 */
export const CASES = [
  { id: 'normal-way', name: 'Normal way', asks: 'What happens when everything goes as planned?' },
  { id: 'other-ways', name: 'Every other way', asks: 'What other ways lead to the end, or away from it, and what happens on each?' },
  { id: 'nothing-yet', name: 'Nothing there yet', asks: 'What does a person see when there is nothing yet: an empty list, no data, the first use?' },
  { id: 'wrong-input', name: 'Wrong input', asks: 'What happens when something is entered or sent that is missing, wrong or cannot be read?' },
  { id: 'limits', name: 'Just below and above each limit', asks: 'What happens exactly at a limit, just below it and just above it?' },
  { id: 'no-right', name: 'No right', asks: 'What happens when somebody without the right tries it?' },
  { id: 'two-people', name: 'Two people at once', asks: 'What happens when two people or two programs do it at the same time?' },
  { id: 'outside-fails', name: 'An outside system fails', asks: 'What happens when another system does not answer, answers late or answers with an error?' },
  { id: 'twice', name: 'Done twice', asks: 'What happens when the same thing is sent, pressed or run a second time?' },
  { id: 'taken-back', name: 'Taken back', asks: 'Can it be undone, cancelled or corrected afterwards, and what happens then?' },
  { id: 'fields-buttons', name: 'Each field and button', asks: 'What does each field take, and what does each button do?' },
  { id: 'recorded-told', name: 'Recorded, and who is told', asks: 'What is written down about it, for how long, and who gets a message?' },
  { id: 'dates-languages', name: 'Dates and languages', asks: 'Which time zone, day, number format, currency and language count?' },
] as const satisfies ReadonlyArray<{ id: string; name: string; asks: string }>

export type CaseId = (typeof CASES)[number]['id']
export const CASE_IDS = CASES.map((c) => c.id) as [CaseId, ...CaseId[]]
