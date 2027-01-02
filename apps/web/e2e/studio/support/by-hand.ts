/**
 * A person who makes a package with the canvas alone (STU-5). What they want to have stands in the files of an example; how they get there
 * is what the page offers: the parts, the "+" of the picture, and the forms. Nothing is written into a file by the test.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { formAt, isSettled, isWord, textOfValue, type FormField } from '@nexgile/agent-spec/forms'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, listsInside, type PartName, type Step, type StepPath } from '@nexgile/agent-spec/schema'

type Fields = Record<string, unknown>
/** What an agent can do besides its tools has a switch of its own, by its field in the file. So have the sources of its answer, also at a step. */
const SWITCHES: Readonly<Record<string, string>> = { calculate: 'data-calculate', workbench: 'data-own-workbench', write_files: 'data-writes', sources: 'data-sources' }
/** They stand beside the switch for the sources, each with its own. */
const BESIDE_SOURCES: Readonly<Record<string, string>> = { what_was_done: 'data-work', every_question: 'data-asked' }
const IS_REFERENCE = /^\$\{[^{}]+\}$/

export class ByHand {
  /** What a workflow may use, by its file: it is allowed once. */
  private readonly allowed = new Set<string>()

  constructor(private readonly page: Page, private readonly wanted: PackageFiles) {}

  private valueAt(file: string, path: StepPath): unknown {
    return path.reduce<unknown>((value, name) => (value as Fields | undefined)?.[name], lookAt(this.wanted, file)?.value)
  }
  private place(part: PartName, id: string): { file: string; path: StepPath } {
    return part === 'connections' || part === 'models' ? { file: filePath(part), path: [part, id] } : part === 'manifest' ? { file: filePath(part), path: [] } : { file: filePath(part, id), path: [] }
  }

  /** Makes one thing with "All parts" and fills in its form. */
  async make(part: PartName, id: string, options: { without?: readonly string[] } = {}): Promise<void> {
    const { file, path } = this.place(part, id)
    const value = this.valueAt(file, path) as { title?: string; description?: string }
    await this.page.locator('[data-parts-open]').click()
    await this.page.locator(`[data-new-part="${part}"]`).click()
    await this.page.locator('[data-new-thing-title]').fill(value.title ?? value.description ?? id)
    if (part !== 'manifest') await this.page.locator('[data-new-thing-id]').fill(id)
    await this.page.keyboard.press('Enter')
    await expect(this.page.getByRole('dialog')).toHaveCount(0)
    await this.fillThing(part, id, options)
  }

  /** Opens a thing that is there from the list of all parts. */
  async open(part: PartName, id = ''): Promise<Locator> {
    const name = id === '' ? part : `${part}/${id}`
    const panel = this.page.locator(`[data-thing="${part}/${id}"]`)
    if (!(await panel.isVisible())) {
      await this.page.locator('[data-parts-open]').click()
      await this.page.locator(`[data-open-part="${part}/${id}"], [data-open-part="${name}"]`).click()
    }
    await expect(panel).toBeVisible()
    return panel
  }

  async fillThing(part: PartName, id: string, { without = [], only }: { without?: readonly string[]; only?: readonly string[] } = {}): Promise<void> {
    const { file, path } = this.place(part, id)
    const panel = part === 'manifest' ? await this.open(part) : this.page.locator(`[data-thing="${part}/${id}"]`)
    await expect(panel).toBeVisible()
    await this.fill(panel, file, path, (name) => (only ? only.includes(name) : !['id', 'title', 'state', 'approved', 'steps', ...without].includes(name) || (name === 'title' && part === 'manifest')))
  }

  /** The whole form of one place, field by field: first what it is about, because other fields ask for the names in it. */
  private async fill(panel: Locator, file: string, path: StepPath, isWanted: (name: string) => boolean): Promise<void> {
    const root = formAt(this.wanted, file, path)!
    if (root.input.kind !== 'group') throw new Error(`${file} has no fields.`)
    // What a new thing says and nobody wants is looked for once, so the form has to be there first
    await expect(panel.locator('[data-field]').first()).toBeVisible()
    const fields = root.input.fields.filter((field) => !isSettled(field) && isWanted(String(field.name)))
    await this.takeAway(panel, fields, path.length)
    const isFirst = ({ name }: FormField) => Number(file.startsWith('workflows/') && name === 'input')
    for (const field of fields.sort((a, b) => isFirst(b) - isFirst(a))) {
      if (field.value === undefined) continue
      // With the library, both lists of texts are one row (LIB-3)
      if (file.startsWith('agents/') && path.length === 0 && (field.name === 'skills' || field.name === 'always_read') && await panel.locator('[data-texts-known]').count() > 0) {
        await this.knows(panel, field.name, field.value as string[])
        continue
      }
      // Languages are chosen by their names, one after the other (END-5)
      if (file.startsWith('agents/') && path.length === 0 && field.name === 'languages') {
        await this.writesIn(panel.locator('[data-languages]'), field.value as { only: string[]; others: string })
        continue
      }
      // Which flow a step starts is asked for in one place, together with the project that has it (FLW-5)
      const other = panel.locator('[data-other-flow="own"]')
      if (file.startsWith('workflows/') && field.name === 'workflow' && await other.count() > 0) {
        await other.getByRole('combobox').last().selectOption(String(field.value))
        continue
      }
      const mark = (file.startsWith('agents/') && path.length === 0) || (file.startsWith('workflows/') && field.name === 'sources' && this.valueAt(file, [...path, 'kind']) === 'agent') ? SWITCHES[String(field.name)] : undefined
      if (mark === undefined) await this.set(panel, panel, field, path.length)
      else await this.turnOn(panel, mark, file, field)
    }
  }

  private async knows(panel: Locator, list: 'skills' | 'always_read', names: readonly string[]): Promise<void> {
    for (const [index, name] of names.entries()) {
      const row = panel.locator(`[data-text-known="${name}"]`)
      if (await row.count() === 0) await panel.locator('[data-text-add]').selectOption(name)
      await row.getByRole('combobox').selectOption(list === 'skills' ? 'opened' : String(index))
      await expect(row).toHaveAttribute('data-text-read', list === 'skills' ? 'opened' : String(index + 1))
    }
  }

  private async switchOn(row: Locator): Promise<void> {
    // A step has what its agent says until it says something itself
    if (await row.getByRole('switch').getAttribute('aria-checked') === 'false') await row.getByRole('switch').click()
    await expect(row.getByRole('switch')).toHaveAttribute('aria-checked', 'true')
  }

  private async turnOn(panel: Locator, mark: string, file: string, { path, value }: FormField): Promise<void> {
    const row = panel.locator(`[${mark}]`)
    await this.switchOn(row)
    // What an answer is held against besides its sources has a switch of its own, and what follows is asked for once for all of them
    if (mark === 'data-sources') for (const [name, own] of Object.entries(BESIDE_SOURCES)) if ((value as Fields)[name] === true) await this.switchOn(panel.locator(`[${own}]`))
    const more = row.locator('button[aria-expanded="false"][aria-controls$="-more"]')
    if (await more.count() > 0) await more.click()
    await this.fill(row, file, path, (name) => mark !== 'data-sources' || (name !== 'every_sentence' && !Object.hasOwn(BESIDE_SOURCES, name)))
  }

  private async writesIn(row: Locator, { only, others }: { only: readonly string[]; others: string }): Promise<void> {
    await this.switchOn(row)
    const has = (name: string) => row.locator(`[data-language="${name}"]`)
    for (const name of only) {
      if (await has(name).count() === 0) await row.getByRole('combobox').first().selectOption(name)
      await expect(has(name)).toBeVisible()
    }
    // The first of them is for everybody else until somebody chooses another one, and only what was chosen stands in the file
    const rest = row.getByRole('combobox').last()
    for (const name of [...only.filter((one) => one !== others).slice(0, 1), others]) { await rest.selectOption(name); await expect(rest).toHaveValue(name) }
  }

  /** What a new thing says and nobody wants here. */
  private async takeAway(panel: Locator, fields: readonly FormField[], depth: number): Promise<void> {
    for (const field of fields) {
      const button = this.row(panel, field, depth).locator('[data-take]').first()
      if (field.value === undefined && await button.isVisible()) await button.click()
    }
  }

  private row = (panel: Locator, field: FormField, depth: number): Locator => panel.locator(`[data-field="${field.path.slice(depth).join('.')}"]`).first()

  /** One field: opens it when it is not there yet, chooses its form, and fills in what stands in it. */
  private async set(panel: Locator, parent: Locator, field: FormField, depth: number): Promise<void> {
    const row = this.row(panel, field, depth)
    const chip = parent.locator(`[data-more-field="${field.name}"]`).last()
    await expect(row.or(chip).first()).toBeVisible()
    if (!(await row.isVisible())) await chip.click()
    await expect(row).toBeVisible()
    await this.answer(panel, row, field, depth)
  }

  private async answer(panel: Locator, row: Locator, field: FormField, depth: number, isRoot = false): Promise<void> {
    const { value, ways, way, input } = field
    let within = row
    if (ways.length > 0 && !isRoot) {
      const choice = row.locator('[data-ways] select').first()
      if ((await choice.inputValue()) !== way) await choice.selectOption(way!)
      if (isWord(field)) return
      within = row.locator('[data-ways] + div').first()
    }
    if (typeof value === 'string' && IS_REFERENCE.test(value) && field.takes) {
      // Chosen from what the run knows here, where the page knows it too
      const known = within.locator('select[data-value-choice]').first()
      if (await known.locator(`option[value="${value}"]`).count() > 0) {
        await known.selectOption(value)
        return
      }
      if (input.kind === 'choice') throw new Error(`The page does not offer ${value} for ${field.path.join('.')}.`)
    }
    switch (input.kind) {
      case 'group':
        for (const one of input.fields) if (one.value !== undefined && !isSettled(one)) await this.set(panel, row, one, depth)
        // A range begins with "more than", which is not wanted in each
        await this.takeAway(panel, input.fields, depth)
        return
      case 'named': return this.named(panel, row, input.fields, depth)
      case 'list': return this.list(panel, row, input.items, depth)
      case 'steps': return
      case 'open': throw new Error(`Nobody can say which form ${field.path.join('.')} has.`)
      case 'choice': await within.locator('select:not([data-value-choice])').first().selectOption(String(value)); return
      case 'yesNo': await within.locator('select:not([data-value-choice])').first().selectOption(String(value)); return
      case 'name': {
        const names = within.locator('select:not([data-value-choice])').first()
        if (await names.count() > 0) await names.selectOption(String(value))
        else await this.write(within, String(value))
        return
      }
      case 'any': return this.write(within, textOfValue(value))
      default: return this.write(within, String(value))
    }
  }

  private async write(within: Locator, text: string): Promise<void> {
    const box = within.locator('input, textarea').first()
    await box.fill(text)
    // In a date, Tab goes from the day to the month
    await box.press(await box.getAttribute('type') === 'date' ? 'Enter' : 'Tab')
  }

  private async named(panel: Locator, row: Locator, fields: readonly FormField[], depth: number): Promise<void> {
    // An amount can take its currency from a field beside it, which has to be there
    const last = (one: FormField) => Number(JSON.stringify(one.value)?.includes('"currency_field"') ?? false)
    for (const one of [...fields].sort((a, b) => last(a) - last(b))) {
      if (one.value === undefined) continue
      const own = this.row(panel, one, depth)
      const entry = panel.locator(`[data-entry="${one.path.slice(depth).join('.')}"]`)
      if (one.isFree && !(await own.or(entry).first().isVisible())) {
        const name = row.locator('[data-new-name]').last()
        await name.fill(String(one.name))
        await name.press('Enter')
      }
      if (await entry.count() > 0) {
        const button = entry.locator('[data-open-entry]').first()
        if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click()
        await expect(button).toHaveAttribute('aria-expanded', 'true')
      }
      await expect(own).toBeVisible()
      // A free name stands in a field of its own, before the value
      if (one.isFree && await entry.count() === 0) await this.answer(panel, own.locator(':scope > div').nth(1), one, depth)
      else if (one.isFree || await entry.count() > 0) await this.answer(panel, own, one, depth)
      else await this.set(panel, row, one, depth)
    }
  }

  private async list(panel: Locator, row: Locator, items: readonly FormField[], depth: number): Promise<void> {
    const count = async () => Number(await row.locator('[data-list]').first().getAttribute('data-list'))
    for (let now = await count(); now > items.length; now--) {
      await row.locator('[data-entry-take]').last().click()
      await expect.poll(count).toBe(now - 1)
    }
    for (const [index, item] of items.entries()) {
      const key = item.path.slice(depth).join('.')
      const entry = panel.locator(`[data-entry="${key}"]`)
      const own = panel.locator(`[data-field="${key}"]`).first()
      if (await count() <= index) {
        const asWay = row.locator(`[data-add="${item.way ?? ''}"]`).last()
        await (item.way !== undefined && await asWay.count() > 0 ? asWay : row.locator('[data-add=""]').last()).click()
      }
      await expect(entry.or(own).first()).toBeVisible()
      if (await entry.count() > 0) {
        const button = entry.locator('[data-open-entry]').first()
        if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click()
      }
      await this.answer(panel, own, item, depth, item.input.kind === 'group')
    }
  }

  // --- Steps -----------------------------------------------------------------------------------------------------------------------------

  /** All steps of a workflow, in their order, each at its place. */
  async steps(workflow: string): Promise<void> {
    const file = filePath('workflows', workflow)
    const { steps, on_failure: failure } = lookAt(this.wanted, file)!.value as { steps: Step[]; on_failure?: { steps?: Step[] } }
    await this.lane(file, steps, ['steps'], 'in::steps')
    if (failure?.steps) await this.lane(file, failure.steps, ['on_failure', 'steps'], 'in::on_failure.steps')
  }

  private async lane(file: string, steps: readonly Step[], path: StepPath, start: string): Promise<void> {
    let place = start
    for (const [index, step] of steps.entries()) {
      const at = [...path, index]
      await this.step(file, step, at, place)
      for (const inside of listsInside(step)) await this.lane(file, inside.steps, [...at, ...inside.path], `in:${step.id}:${inside.path.join('.')}`)
      place = `after:${step.id}`
    }
  }

  private async step(file: string, step: Step, path: StepPath, place: string): Promise<void> {
    await this.page.locator(`[data-insert="${place}"]`).click()
    await this.page.locator(`[data-new-step-kind="${step.kind}"]`).check()
    if (step.kind === 'script') await this.page.locator('[data-new-step]').getByText(step.language === 'python' ? 'Python' : 'JavaScript', { exact: true }).click()
    await this.page.locator('[data-new-step-title]').fill(step.title)
    await this.page.keyboard.press('Enter')
    const fresh = this.page.locator('[data-step-form]')
    await expect(fresh.getByRole('heading', { level: 3, name: step.title, exact: true })).toBeVisible()
    const panel = this.page.locator(`[data-step-form][data-step-details="${step.id}"]`)
    if (!(await panel.isVisible())) await this.write(fresh.locator('[data-field="id"]').last(), step.id)
    await expect(panel).toBeVisible()
    await this.fill(panel, file, path, (name) => !['id', 'title', 'kind', 'steps'].includes(name))
    const tool = step.kind === 'action' ? step.action : step.kind === 'read' ? step.read : undefined
    if (tool === undefined || this.allowed.has(`${file} ${tool}`)) return
    await panel.locator('[data-allow-it]').click()
    this.allowed.add(`${file} ${tool}`)
  }
}
