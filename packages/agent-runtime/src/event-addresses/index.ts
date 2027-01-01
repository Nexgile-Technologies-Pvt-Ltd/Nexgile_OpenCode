/** Addresses for events of any system (FLW-2, #2063). docs/agents/event-addresses.md is the page. */
export { AddressDoor, type AddressDoorOptions, addressOf, type Arrived, type EventAnswer, type EventResultOfOne } from './door.ts'
export { type AddressActor, AddressDesk, type AddressDeskOptions, type AddressState, type AddressToSee, type ArrivalToSee, kindsIn, type MessageToSee, type NoMessage, type SecretChange, type SecretToSee, type WorkflowForEvents } from './desk.ts'
export type { MadeUpMessage } from './example.ts'
export { exampleOf, type Message, needsCertificate, secretOfForm, wrongSecret } from './forms.ts'
export { type KeptMessage, openMessage } from './kept.ts'
export { ADDRESS_KEY, isOwnAddress, keyOfAddress, placeOfAddress } from './key.ts'
export type { AddressProblem, EventLook } from './look.ts'
export { addressSchema, DEFAULT_PER_MINUTE, type EventAddress, type EventAddresses, MOST_ADDRESSES, MOST_KEEP_DAYS, MOST_KILOBYTES, MOST_PER_MINUTE, problemsOfAddress, type Sign, SIGN_FORMS, type SignForm } from './setting.ts'
