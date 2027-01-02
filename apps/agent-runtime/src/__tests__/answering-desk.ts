/** An agent with which people talk, beside the one that answers letters. It says what its instructions say, so a release can repair it. */
import { letterFiles } from './quality-world.ts'

const desk = (says: string): string => `id: desk
title: Answers questions
role: You help the people of a shop.
instructions: ${says}
model: main
mode: read
tools: []
input: { type: object, properties: {} }
output: { type: object, properties: { answer: { type: string, maxLength: 2000 } }, required: [answer] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
chat: { open_to: [role:clerk], time_zone: Europe/Berlin, keep: 30d, max_turns: 20, budget: { money: { amount: "1.00", currency: EUR } } }
`
export const withDesk = (says: string, letters = 'Be friendly.') => letterFiles(letters, { 'agents/desk.yaml': desk(says) })
