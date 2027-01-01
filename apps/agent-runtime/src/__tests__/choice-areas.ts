/**
 * Areas of the bench in which one name of a package stands for several accounts (TOL-2, #2151): three made-up suppliers behind "supplier", a workflow that a
 * person starts by hand, by the clock or by an event, and that asks somebody from 500 euros on, and an agent to talk with that reads an order.
 */
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { ChoicesWorld, ORDER_FILES, reads, returns } from './choices-world.ts'
import { installedRelease } from './installed-release.ts'
import { openFilesIn } from './worker-shop.ts'

export const CHOICE_AREAS = ['haberdashery', 'milliner', 'tailory', 'clothworks', 'hosiery', 'drapery', 'lacework', 'glovery']
/** Its switches are off: everything is as before. */
export const WITHOUT_CHOICES = 'buttonhole'

const TRIGGERS = `
  - { id: by-hand, kind: manual }
  - { id: by-shop, kind: api }
  - { id: at-night, kind: schedule, title: Each night, cron: "0 3 * * *", case_key: "\${run.id}", input: { order: "N-1" } }
  - { id: warehouse, kind: event, title: Orders of the warehouse, proof: signature }`
const CLERK = {
  'models.yaml': 'models:\n  main: { description: Reads and answers. }\n',
  'agents/clerk.yaml': `id: clerk
title: Knows the orders
role: You work in the purchasing team of a shop.
instructions: Look at the order before you answer.
model: main
mode: act
tools: [read:get-order]
output: { type: object, properties: { answer: { type: string, maxLength: 5000 } }, required: [answer] }
chat: { open_to: [role:operator, role:administrator], time_zone: Europe/Berlin, keep: 30d, max_turns: 20, budget: { money: { amount: "2.00", currency: EUR } } }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 6
`,
}
/** As the people of this area call it. */
const named = (files: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(files).map(([path, text]) => [path, text.replace(/^connection: shop$/m, 'connection: supplier').replace('  shop: {', '  supplier: { title: The supplier,')]))

export class ChoiceAreas {
  readonly world = new ChoicesWorld()
  readonly env = this.world.env

  /** Also one with the name that the package itself has: it works with that until somebody says what there is to choose. */
  connections = (area: string): string => ([...CHOICE_AREAS, WITHOUT_CHOICES].includes(area) ? `${this.world.connections}${this.world.connections.split('\n')[0]!.replace('shop-north', 'supplier')}\n` : '')

  /** The package is there. `more`: other workflows of it. */
  async openIn(program: Program, area: string, more: Record<string, string> = {}): Promise<void> {
    const order = { 'workflows/order.yaml': returns('order')['workflows/order.yaml']!.replace('title: Take back an order', 'title: Order from a supplier').replace(/^triggers: .*$/m, `triggers:${TRIGGERS}`) }
    const look = { 'workflows/look.yaml': reads('look')['workflows/look.yaml']!.replace('title: Take back an order', 'title: Look at an order') }
    await openFilesIn(area, program, named({ ...ORDER_FILES, ...CLERK, ...more }), [order, look])
  }

  /** The package `spares` is installed, and nobody can activate it yet: it calls its connection `depot`, and the area has none of this name. */
  async installIn(program: Program, area: string): Promise<void> {
    const files = Object.entries({ ...reads('look'), ...ORDER_FILES }).map(([path, text]) => [path, text.replace(/^connection: shop$/m, 'connection: depot').replace('  shop: {', '  depot: { title: The depot,')])
    await installedRelease(program, { files: packageOf(Object.fromEntries(files), 'spares') }, area)
  }

  stop = (): Promise<unknown> => this.world.stop()
}
