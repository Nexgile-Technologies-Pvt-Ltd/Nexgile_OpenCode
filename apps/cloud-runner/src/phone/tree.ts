/**
 * What is on a phone's screen, as its accessibility service says it (`uiautomator dump`): the parts that a person can touch or read, with the words that
 * the browser's tool uses for the same thing (`@e5 [button] "Save"`).
 */

export interface PhoneBox {
  left: number
  top: number
  right: number
  bottom: number
}

export interface PhoneElement {
  /** `@e1` and so on, from the top. */
  ref: string
  role: string
  name: string
  /** What is typed in a field. */
  value?: string
  /** The phone does not say whether `value` was typed or is only the field's hint. */
  isPerhapsHint?: true
  /** The part's own id in the app, without its package. */
  id?: string
  app: string
  box: PhoneBox
  isPassword?: true
  isFocused?: true
  isChecked?: true
  isDisabled?: true
  isSelected?: true
  /** It can be touched, or typed into. */
  takesTouch?: true
  scrolls?: true
}

export interface PhoneScreen {
  /** The package of what is in front. */
  app: string
  /** How the screen was held: quarter turns from upright. */
  quarters: number
  elements: PhoneElement[]
}

interface Node {
  attributes: Map<string, string>
  children: Node[]
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const plain = (text: string): string => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name: string) => {
  if (name[0] !== '#') return ENTITIES[name] ?? whole
  const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
})

/** The dump's own small XML: `hierarchy` and in it `node` with attributes. */
function parse(xml: string): Node {
  const root: Node = { attributes: new Map(), children: [] }
  const open: Node[] = [root]
  for (const tag of xml.matchAll(/<(\/?)([a-z]+)((?:\s+[\w-]+="[^"]*")*)\s*(\/?)>/g)) {
    const [, isEnd, , attributes, isEmpty] = tag
    if (isEnd) {
      if (open.length > 1) open.pop()
      continue
    }
    const node: Node = { attributes: new Map([...attributes!.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name!, plain(value!)])), children: [] }
    open.at(-1)!.children.push(node)
    if (!isEmpty) open.push(node)
  }
  return root
}

/** By the end of the class: apps have their own kinds below these names (`AppCompatButton`, `MaterialSwitch`). */
const ROLES: readonly [RegExp, string][] = [
  [/(EditText|AutoCompleteTextView)$/, 'textbox'],
  [/(Switch|SwitchCompat|ToggleButton)$/, 'switch'],
  [/CheckBox$/, 'checkbox'],
  [/RadioButton$/, 'radio'],
  [/SeekBar$/, 'slider'],
  [/ProgressBar$/, 'progressbar'],
  [/Spinner$/, 'combobox'],
  [/(Button|Chip)$/, 'button'],
  [/(ImageView)$/, 'image'],
  [/WebView$/, 'web page'],
  [/(RecyclerView|ListView|GridView|ViewPager2?)$/, 'list'],
  [/ScrollView$/, 'scroll area'],
]

const is = (node: Node, name: string): boolean => node.attributes.get(name) === 'true'
const roleOf = (node: Node): string | undefined => ROLES.find(([ending]) => ending.test(node.attributes.get('class') ?? ''))?.[1]
const own = (node: Node): string => (node.attributes.get('content-desc') || node.attributes.get('text') || '').trim()

function boxOf(node: Node): PhoneBox | null {
  const [, left, top, right, bottom] = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(node.attributes.get('bounds') ?? '') ?? []
  if (left === undefined) return null
  const box = { left: Number(left), top: Number(top), right: Number(right), bottom: Number(bottom) }
  return box.right > box.left && box.bottom > box.top ? box : null
}

/** A row that can be touched says what its parts say, up to the next part that can be touched itself. */
function wordsIn(node: Node): string[] {
  return node.children.flatMap((child) => {
    if (is(child, 'clickable') || is(child, 'checkable')) return []
    const said = own(child)
    return [...(said ? [said] : []), ...wordsIn(child)]
  })
}

const NAME_LENGTH = 300
const cut = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > NAME_LENGTH ? `${line.slice(0, NAME_LENGTH - 1)}…` : line
}

/** What the keyboard knows of the field that has the cursor (`dumpsys input_method`): its hint, empty when it has none. */
function hintAtCursor(keyboard: string, app: string): string | undefined {
  const said = [...keyboard.matchAll(/hintText=(.*?)(?: label=.*)?\r?\n\s*packageName=(\S+)/g)].findLast(([, , owner]) => owner === app)?.[1]
  return said === 'null' ? '' : said?.trim()
}

/**
 * @param keyboard Before Android 16 the dump shows the hint of an empty field as its text and does not say so. The keyboard says it for the field with the cursor.
 * @param hints What it said so far, by the app and the field's id; more is added.
 */
export function screenOf(xml: string, keyboard = '', hints = new Map<string, string>()): PhoneScreen {
  if (!xml.includes('<hierarchy')) throw new Error('The phone did not say what is on its screen.')
  const root = parse(xml)
  const hierarchy = root.children[0]!
  const elements: PhoneElement[] = []
  const below = (node: Node): Node[] => [node, ...node.children.flatMap(below)]
  const fields = below(hierarchy).filter(node => roleOf(node) === 'textbox')
  /** Null for the fields of rows that all have the same id. */
  const keyOf = (field: Node): string | null => {
    const id = field.attributes.get('resource-id')
    return id && fields.filter(other => other.attributes.get('resource-id') === id).length === 1 ? `${field.attributes.get('package')}/${id}` : null
  }
  const cursor = fields.find(field => is(field, 'focused'))
  const atCursor = cursor && hintAtCursor(keyboard, cursor.attributes.get('package') ?? '')
  const keyAtCursor = cursor && keyOf(cursor)
  if (keyAtCursor && atCursor !== undefined) hints.set(keyAtCursor, atCursor)
  const hintOf = (field: Node): string | undefined => field.attributes.get('hint')?.trim() ?? (field === cursor ? atCursor : undefined) ?? hints.get(keyOf(field) ?? '')
  let app = ''
  const look = (node: Node, isInTouched: boolean) => {
    const box = boxOf(node)
    const role = roleOf(node)
    const owner = node.attributes.get('package') ?? ''
    if (owner && !app) app = owner
    const takesTouch = is(node, 'clickable') || is(node, 'checkable') || is(node, 'long-clickable') || role === 'textbox'
    const said = own(node)
    const isField = role === 'textbox'
    const text = (node.attributes.get('text') ?? '').trim()
    // The hint of a field is its name; what is typed in it is its value
    const known = isField ? hintOf(node) : undefined
    const hint = known ?? ''
    const name = isField ? node.attributes.get('content-desc')?.trim() || hint : said || (takesTouch ? wordsIn(node).join(', ') : '')
    const id = (node.attributes.get('resource-id') ?? '').replace(/^.*:id\//, '')
    const scrolls = is(node, 'scrollable')
    const isRead = said !== '' && !isInTouched
    if (box && (takesTouch || isRead || scrolls || role === 'progressbar')) {
      const value = isField && text && text !== hint && !is(node, 'password') ? cut(text) : undefined
      elements.push({
        ref: `@e${elements.length + 1}`,
        role: role ?? (takesTouch ? 'button' : scrolls ? 'scroll area' : 'text'),
        name: cut(name),
        ...(value !== undefined ? { value } : {}),
        ...(value !== undefined && known === undefined ? { isPerhapsHint: true as const } : {}),
        ...(id ? { id } : {}),
        app: owner,
        box,
        ...(is(node, 'password') ? { isPassword: true as const } : {}),
        ...(is(node, 'focused') ? { isFocused: true as const } : {}),
        ...(is(node, 'checked') ? { isChecked: true as const } : {}),
        ...(is(node, 'selected') ? { isSelected: true as const } : {}),
        ...(node.attributes.get('enabled') === 'false' ? { isDisabled: true as const } : {}),
        ...(takesTouch ? { takesTouch: true as const } : {}),
        ...(scrolls ? { scrolls: true as const } : {}),
      })
    }
    for (const child of node.children) look(child, isInTouched || (takesTouch && !isField))
  }
  for (const node of hierarchy.children) look(node, false)
  return { app, quarters: Number(hierarchy.attributes.get('rotation')) || 0, elements }
}

export const middleOf = ({ left, top, right, bottom }: PhoneBox): { x: number; y: number } => ({ x: Math.floor((left + right) / 2), y: Math.floor((top + bottom) / 2) })

const isSame = (a: PhoneElement, b: PhoneElement): boolean => a.role === b.role && a.name === b.name && a.id === b.id && a.app === b.app

/**
 * Where the part that an agent saw as `ref` is now: the screen can have moved since it looked. The same part among those that look the same, or, when its
 * words changed, the only one with its id. Null: it is not there any more.
 */
export function sameElement(before: PhoneScreen, ref: string, now: PhoneScreen): PhoneElement | null {
  const seen = before.elements.find(element => element.ref === ref)
  if (!seen) return null
  const alikeBefore = before.elements.filter(element => isSame(element, seen))
  const alike = now.elements.filter(element => isSame(element, seen))
  // Rows with the same words: which one it was can be told only while there are as many as before
  if (alike.length > 0) return alike.length === alikeBefore.length ? alike[alikeBefore.indexOf(seen)]! : null
  const withId = seen.id ? now.elements.filter(element => element.id === seen.id && element.role === seen.role && element.app === seen.app) : []
  return withId.length === 1 ? withId[0]! : null
}

export function lineOf(element: PhoneElement): string {
  const states = [
    element.isPerhapsHint && 'perhaps only its hint', element.isFocused && 'focused', element.isChecked && 'checked', element.isSelected && 'selected', element.isDisabled && 'disabled', element.scrolls && 'scrolls', element.isPassword && 'password',
  ].filter(Boolean)
  return `  ${element.ref} [${element.role}] ${JSON.stringify(element.name)}${element.value !== undefined ? ` value=${JSON.stringify(element.value)}` : ''}${element.id ? ` #${element.id}` : ''}${states.length > 0 ? ` (${states.join(', ')})` : ''}`
}

/** The parts that match all words of a question, in their role, name, value or id. */
export function found(screen: PhoneScreen, question: string): PhoneElement[] {
  const words = question.toLowerCase().split(/\s+/).filter(Boolean)
  return screen.elements.filter((element) => {
    const all = `${element.role} ${element.name} ${element.value ?? ''} ${element.id ?? ''}`.toLowerCase()
    return words.every(word => all.includes(word))
  })
}
