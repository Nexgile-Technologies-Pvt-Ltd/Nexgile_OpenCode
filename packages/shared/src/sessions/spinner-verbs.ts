/**
 * The words the chat's live line shows while the agent works, as Claude Code's spinner verbs.
 *
 * Claude Code (the CLI bundled with @anthropic-ai/claude-agent-sdk 0.3.321) picks one word at random
 * from this list when a request starts and keeps it for that request ("✻ Cogitating… 12s"). What
 * the agent is doing wins over the word: a status (compacting, hooks), then the to-do in progress
 * by its active form ("Running the tests…"). Its `spinnerVerbs` setting appends words to the list or
 * replaces it ({ mode: 'append' | 'replace', verbs }); config.json `spinnerVerbs` here, edited in
 * Settings → Appearance → Working words.
 *
 * The app's live line goes one step further: it shows a new random word every few seconds while the
 * agent works (renderer `lib/spinner-verbs.ts` `rotatingVerb`), not one for the whole request.
 *
 * Browser-safe: the renderer's live line and the settings page use it.
 */

/** Claude Code's default spinner verbs, word for word, without its brand word "Clauding". */
export const DEFAULT_SPINNER_VERBS: readonly string[] = Object.freeze([
  'Accomplishing', 'Actioning', 'Actualizing', 'Architecting', 'Baking', 'Beaming', "Beboppin'", 'Befuddling',
  'Billowing', 'Blanching', 'Bloviating', 'Boogieing', 'Boondoggling', 'Booping', 'Bootstrapping', 'Brewing',
  'Bunning', 'Burrowing', 'Calculating', 'Caramelizing', 'Cascading', 'Catapulting', 'Cerebrating', 'Channeling',
  'Choreographing', 'Churning', 'Coalescing', 'Cogitating', 'Combobulating', 'Composing', 'Computing',
  'Concocting', 'Considering', 'Contemplating', 'Cooking', 'Crafting', 'Creating', 'Crunching', 'Crystallizing',
  'Cultivating', 'Deciphering', 'Deliberating', 'Determining', 'Dilly-dallying', 'Discombobulating', 'Doing',
  'Doodling', 'Drizzling', 'Ebbing', 'Effecting', 'Elucidating', 'Embellishing', 'Enchanting', 'Envisioning',
  'Fermenting', 'Fiddle-faddling', 'Finagling', 'Flambéing', 'Flibbertigibbeting', 'Flowing', 'Flummoxing',
  'Fluttering', 'Forging', 'Forming', 'Frolicking', 'Frosting', 'Gallivanting', 'Galloping', 'Garnishing',
  'Generating', 'Gesticulating', 'Germinating', 'Gitifying', 'Grooving', 'Gusting', 'Harmonizing', 'Hashing',
  'Hatching', 'Herding', 'Honking', 'Hullaballooing', 'Hyperspacing', 'Ideating', 'Imagining', 'Improvising',
  'Incubating', 'Inferring', 'Infusing', 'Ionizing', 'Jitterbugging', 'Julienning', 'Kerfuffling', 'Kneading',
  'Leavening', 'Levitating', 'Lollygagging', 'Manifesting', 'Marinating', 'Meandering', 'Metamorphosing',
  'Misting', 'Moonwalking', 'Moseying', 'Mulling', 'Mustering', 'Nebulizing', 'Nesting', 'Newspapering',
  'Noodling', 'Nucleating', 'Onioning', 'Orbiting', 'Orchestrating', 'Osmosing', 'Perambulating', 'Percolating',
  'Perusing', 'Philosophizing', 'Photosynthesizing', 'Polishing', 'Pollinating', 'Pondering', 'Pontificating',
  'Pouncing', 'Precipitating', 'Prestidigitating', 'Processing', 'Proofing', 'Propagating', 'Puttering',
  'Puzzling', 'Quantumizing', 'Razzle-dazzling', 'Razzmatazzing', 'Recombobulating', 'Reticulating', 'Roosting',
  'Ruminating', 'Sautéing', 'Scampering', 'Schlepping', 'Scurrying', 'Seasoning', 'Shenaniganing', 'Shimmying',
  'Simmering', 'Skedaddling', 'Sketching', 'Slithering', 'Smooshing', 'Sock-hopping', 'Spelunking', 'Spinning',
  'Sprouting', 'Stewing', 'Sublimating', 'Swirling', 'Swooping', 'Symbioting', 'Synthesizing', 'Tempering',
  'Thinking', 'Thundering', 'Tinkering', 'Tomfoolering', 'Topsy-turvying', 'Transfiguring', 'Transmogrifying',
  'Transmuting', 'Twisting', 'Undulating', 'Unfurling', 'Unraveling', 'Vibing', 'Waddling', 'Wandering', 'Warping',
  'Whatchamacalliting', 'Whirlpooling', 'Whirring', 'Whisking', 'Wibbling', 'Working', 'Wrangling', 'Zesting',
  'Zigzagging',
])

/** config.json `spinnerVerbs`, as Claude Code's setting of that name. */
export interface SpinnerVerbsSetting {
  /** 'append' adds the words to the defaults; 'replace' uses only them */
  mode: 'append' | 'replace'
  verbs: string[]
}

/** At most this many words of the person's own, each at most this long (a line of the live line). */
export const SPINNER_VERBS_MAX = 200
export const SPINNER_VERB_MAX_CHARS = 40

/** The setting as stored: a known mode and the words trimmed, one line each, without blanks or repeats. */
export function normalizeSpinnerVerbs(value: unknown): SpinnerVerbsSetting | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as { mode?: unknown; verbs?: unknown }
  const mode = raw.mode === 'replace' ? 'replace' : raw.mode === 'append' ? 'append' : undefined
  if (!mode || !Array.isArray(raw.verbs)) return undefined
  const seen = new Set<string>()
  const verbs: string[] = []
  for (const entry of raw.verbs) {
    if (typeof entry !== 'string') continue
    const word = entry.replace(/\s+/g, ' ').trim().slice(0, SPINNER_VERB_MAX_CHARS)
    if (!word || seen.has(word.toLowerCase())) continue
    seen.add(word.toLowerCase())
    verbs.push(word)
    if (verbs.length >= SPINNER_VERBS_MAX) break
  }
  return { mode, verbs }
}

/** The words in use, as Claude Code's: 'replace' with at least one word uses only those; else the defaults plus the person's. */
export function spinnerVerbList(setting?: SpinnerVerbsSetting): readonly string[] {
  if (!setting) return DEFAULT_SPINNER_VERBS
  if (setting.mode === 'replace') return setting.verbs.length > 0 ? setting.verbs : DEFAULT_SPINNER_VERBS
  const defaults = new Set(DEFAULT_SPINNER_VERBS.map(word => word.toLowerCase()))
  return [...DEFAULT_SPINNER_VERBS, ...setting.verbs.filter(word => !defaults.has(word.toLowerCase()))]
}

/** One word at random (Claude Code's `sample`), or '' for an empty list. */
export function pickSpinnerVerb(list: readonly string[], random: () => number = Math.random): string {
  if (list.length === 0) return ''
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))]!
}

/** The word as the live line writes it: with "…", unless it already ends in one. */
export function withEllipsis(text: string): string {
  const trimmed = text.trim()
  return /(?:…|\.\.\.)$/.test(trimmed) ? trimmed : `${trimmed}…`
}
