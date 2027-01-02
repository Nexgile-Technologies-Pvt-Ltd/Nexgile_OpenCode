/**
 * The made-up app on the made-up phone (`phone.ts`): Notes, with the same screens, words and ids as the Android project `infra/dev/fixtures/android-notes`. An
 * `.apk` of the made-up phone is a few lines of JSON (`MadeUpApp`), so a test writes, breaks and repairs one without an Android build.
 */

/** What an `.apk` for the made-up phone holds. */
export interface MadeUpApp {
  package: string
  label: string
  version?: number
  /** The oldest Android that it runs on, by its number (30 is Android 11). */
  minSdk?: number
  /** The processors that its own libraries are built for; none: any. */
  abis?: string[]
  /** It ends as soon as it is opened, with this error. */
  crash?: string
  /** It does not turn with the phone: quarter turns to the left from upright, 0 for one that stays upright and 1 for a game that lies on its side. */
  stays?: 0 | 1
  /** It asks for the camera when it is opened. */
  asksForCamera?: boolean
  /** The words on its button for signing in. */
  signIn?: string
  /** How many notes are there from the start. */
  notes?: number
  /** Opened, it fetches this address and shows what came of it. */
  fetches?: string
}

export interface MadeUpNode {
  kind: string
  text?: string
  description?: string
  hint?: string
  id?: string
  /** The package that it belongs to, when that is not the app in front. */
  app?: string
  box: [left: number, top: number, right: number, bottom: number]
  isClickable?: boolean
  isPassword?: boolean
  isFocused?: boolean
  isChecked?: boolean
  isScrollable?: boolean
  /** Filled in the picture: a button. */
  isStrong?: boolean
  size?: number
}

export interface NotesState {
  screen: 'sign-in' | 'list' | 'edit'
  email: string
  password: string
  search: string
  title: string
  body: string
  focus: 'email' | 'password' | 'search' | 'title' | 'body' | null
  message: string
  notes: string[]
  scrolled: number
  camera: 'asked' | 'allowed' | 'refused' | null
}

export const TEST_ACCOUNT = { email: 'mia@notes.test', password: 'notes-2026' }
export const SIGN_IN = 'Sign in'

const FIRST_NOTES = ['Shopping list', 'Call the plumber', 'Ideas for spring']

export function freshNotes(app: MadeUpApp): NotesState {
  const notes = app.notes === undefined ? [...FIRST_NOTES] : Array.from({ length: app.notes }, (_, i) => `Note ${i + 1}`)
  return { screen: 'sign-in', email: '', password: '', search: '', title: '', body: '', focus: null, message: '', notes, scrolled: 0, camera: app.asksForCamera ? 'asked' : null }
}

const ROW = 96
const WORDS = {
  en: { yours: 'Your notes', search: 'Search', add: 'New note', title: 'Title', body: 'Text', save: 'Save', saved: 'Saved', offline: 'No network. The note is kept on this phone.', wrong: 'This email or password is not right.' },
  de: { yours: 'Deine Notizen', search: 'Suchen', add: 'Neue Notiz', title: 'Titel', body: 'Text', save: 'Speichern', saved: 'Gespeichert', offline: 'Kein Netz. Die Notiz bleibt auf diesem Telefon.', wrong: 'E-Mail oder Passwort stimmt nicht.' },
}
export const wordsIn = (language: string) => (language.startsWith('de') ? WORDS.de : WORDS.en)

const field = (id: string, hint: string, text: string, box: MadeUpNode['box'], isFocused: boolean, isPassword = false): MadeUpNode => ({ kind: 'android.widget.EditText', id, hint, text: text || hint, box, isClickable: true, isFocused, isPassword })
const button = (id: string, text: string, box: MadeUpNode['box']): MadeUpNode => ({ kind: 'android.widget.Button', id, text, box, isClickable: true, isStrong: true })

/** What the app shows on a screen of this size. */
export function notesScreen(app: MadeUpApp, state: NotesState, { width, height, language }: { width: number; height: number; language: string }): MadeUpNode[] {
  const words = wordsIn(language)
  const [left, right] = [40, width - 40]
  const message = (top: number): MadeUpNode[] => (state.message ? [{ kind: 'android.widget.TextView', id: 'message', text: state.message, box: [left, top, right, top + 60] }] : [])
  if (state.camera === 'asked') {
    const app2 = 'com.android.permissioncontroller'
    const middle = Math.floor(height / 2)
    return [
      { kind: 'android.widget.TextView', app: app2, id: 'permission_message', text: `Allow ${app.label} to take pictures and record video?`, box: [80, middle - 160, width - 80, middle - 40] },
      { ...button('permission_allow_foreground_only_button', 'While using the app', [80, middle - 20, width - 80, middle + 70]), app: app2 },
      { ...button('permission_deny_button', 'Don’t allow', [80, middle + 90, width - 80, middle + 180]), app: app2 },
    ]
  }
  switch (state.screen) {
    case 'sign-in': return [
      { kind: 'android.widget.TextView', id: 'heading', text: app.label, box: [left, 110, right, 190], size: 5 },
      field('email', 'Email', state.email, [left, 230, right, 320], state.focus === 'email'),
      field('password', 'Password', state.password, [left, 340, right, 430], state.focus === 'password', true),
      button('sign_in', app.signIn ?? SIGN_IN, [left, 460, right, 560]),
      ...message(580),
    ]
    case 'list': {
      const top = state.message ? 390 : 330
      const rows = state.notes.map((title, i) => ({ title, i })).filter(({ title }) => title.toLowerCase().includes(state.search.toLowerCase()))
      return [
        { kind: 'android.widget.TextView', id: 'heading', text: words.yours, box: [left, 80, right - 260, 150], size: 4 },
        button('add', words.add, [right - 240, 80, right, 160]),
        field('search', words.search, state.search, [left, 200, right, 290], state.focus === 'search'),
        ...message(300),
        { kind: 'androidx.recyclerview.widget.RecyclerView', id: 'notes', box: [0, top, width, height], isScrollable: true },
        ...rows.flatMap(({ title, i }, at): MadeUpNode[] => {
          const y = top + at * ROW - state.scrolled
          return y >= top && y + ROW <= height ? [{ kind: 'android.widget.LinearLayout', id: 'note', text: title, box: [0, y, width, y + ROW], isClickable: true, description: `${title}${i % 2 ? '' : ', starred'}` }] : []
        }),
      ]
    }
    case 'edit': return [
      { kind: 'android.widget.ImageButton', id: 'close', description: 'Back', box: [left, 80, left + 80, 160], isClickable: true },
      button('save', words.save, [right - 200, 80, right, 160]),
      field('title', words.title, state.title, [left, 200, right, 290], state.focus === 'title'),
      field('body', words.body, state.body, [left, 310, right, 520], state.focus === 'body'),
      ...message(540),
    ]
  }
}

/** One touch of the app; true when it changed something. */
export function touchNotes(app: MadeUpApp, state: NotesState, node: MadeUpNode, { hasNetwork, language }: { hasNetwork: boolean; language: string }): void {
  const words = wordsIn(language)
  if (['email', 'password', 'search', 'title', 'body'].includes(node.id ?? '')) {
    state.focus = node.id as NotesState['focus']
    return
  }
  state.focus = null
  switch (node.id) {
    case 'permission_allow_foreground_only_button': state.camera = 'allowed'; return
    case 'permission_deny_button': state.camera = 'refused'; return
    case 'sign_in':
      if (state.email.trim() === TEST_ACCOUNT.email && state.password === TEST_ACCOUNT.password) Object.assign(state, { screen: 'list', message: '' })
      else state.message = words.wrong
      return
    case 'add': Object.assign(state, { screen: 'edit', title: '', body: '', message: '' }); return
    case 'note': Object.assign(state, { screen: 'edit', title: node.text ?? '', body: '', message: '' }); return
    case 'save': {
      if (state.title && !state.notes.includes(state.title)) state.notes.unshift(state.title)
      Object.assign(state, { screen: 'list', message: hasNetwork ? words.saved : words.offline, scrolled: 0 })
      return
    }
    case 'close': Object.assign(state, { screen: 'list', message: '', scrolled: 0 })
  }
}

export function scrollNotes(state: NotesState, by: number): void {
  if (state.screen === 'list') state.scrolled = Math.max(0, Math.min(Math.max(0, (state.notes.length - 3) * ROW), Math.round((state.scrolled + by) / ROW) * ROW))
}
