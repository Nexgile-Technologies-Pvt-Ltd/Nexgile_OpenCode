/**
 * Design styles (ART-52, #289): twelve named looks a page, a deck or a dashboard can take whole.
 *
 * Each style is a complete token set in light and dark (grounds, ink, rules, two accents, the
 * semantic colours and an eight-colour chart palette), a font pairing from the bundled kit, radii,
 * shadows, density and a decoration motif. One source for every surface:
 *
 * - `kit:styles/<id>.css` (written by `scripts/build-design-kit.ts`): the tokens on `:root`, dark
 *   values for `prefers-color-scheme` and `data-theme`, and the style's faces. A page links it with
 *   `kit:ui.css` (`design-ui-css.ts`) and has a finished look before it writes any CSS of its own.
 * - Deck themes (`canvas-spec.ts`, ART-55) and dashboards (ART-56) read the same values.
 * - The agent's design brief (ART-54) lists them with `designStylesCatalogMarkdown()`.
 *
 * Every text/ground pair keeps WCAG AA in both themes (`__tests__/design-styles.test.ts`).
 * Browser-safe: plain data and string building only.
 */

export type DesignStyleId =
  | 'studio'
  | 'editorial'
  | 'executive'
  | 'midnight'
  | 'aurora'
  | 'bold'
  | 'paper'
  | 'terminal'
  | 'botanical'
  | 'sunset'
  | 'nordic'
  | 'mono'

/** The colour roles of one theme. Every value is `#RRGGBB`. */
export interface DesignStyleColors {
  /** The page ground. */
  paper: string
  /** Cards and panels on the paper. */
  surface: string
  /** A recessed ground: a table header, a code block, an alternate section. */
  well: string
  /** Body text and headings. */
  ink: string
  /** Secondary text: labels, captions, axis text. 4.5:1 on paper, surface and well. */
  muted: string
  /** Borders and dividers. */
  rule: string
  /** The main accent: buttons, links, the first series. 4.5:1 on paper as text. */
  accent: string
  /** Text on an accent fill. */
  accentInk: string
  /** A tinted ground for a highlight, a selected row, an icon tile. */
  accentSoft: string
  /** The second accent, for a highlight word, a second series, a badge. 3:1 on paper. */
  accent2: string
  good: string
  warn: string
  bad: string
  /** Eight chart series colours, in order. Each 3:1 on paper. */
  chart: readonly string[]
  /** The two ends of the style's hero gradient (decoration only, never behind body text alone). */
  heroFrom: string
  heroTo: string
}

export type DesignStyleMotif = 'mesh' | 'grid' | 'rule' | 'glow' | 'band' | 'dots' | 'none'

export interface DesignStyle {
  id: DesignStyleId
  name: string
  /** One line: the feel. */
  mood: string
  /** What it suits, for the agent's choice. */
  useFor: string
  fonts: {
    /** Kit family for titles. */
    display: string
    /** Kit family for everything else. */
    text: string
    /** Kit family for figures and code. */
    mono: string
    /** Weight of display titles. */
    displayWeight: number
    /** Letter-spacing of display titles, in em. */
    displayTracking: number
  }
  /** Corner radii in px: small (badges, inputs), medium (cards), large (heroes, feature panels). */
  radius: { sm: number; md: number; lg: number }
  shadow: 'none' | 'soft' | 'lifted' | 'glow'
  density: 'airy' | 'regular' | 'compact'
  motif: DesignStyleMotif
  light: DesignStyleColors
  dark: DesignStyleColors
}

const style = (s: DesignStyle): DesignStyle => s

/** The twelve styles, in the order the agent and the picker show them. */
export const DESIGN_STYLES: readonly DesignStyle[] = [
  style({
    id: 'studio',
    name: 'Studio',
    mood: 'Crisp product UI: white cards on a cool ground, cobalt accent, generous spacing.',
    useFor: 'SaaS dashboards, product pages, tools, settings, internal apps',
    fonts: { display: 'Bricolage Grotesque', text: 'Public Sans', mono: 'JetBrains Mono', displayWeight: 700, displayTracking: -0.02 },
    radius: { sm: 6, md: 12, lg: 20 },
    shadow: 'soft',
    density: 'regular',
    motif: 'grid',
    light: {
      paper: '#F5F7FA', surface: '#FFFFFF', well: '#EDF1F6', ink: '#0F1724', muted: '#4F5B6D', rule: '#DCE3EC',
      accent: '#0B5FD9', accentInk: '#FFFFFF', accentSoft: '#E3EDFC', accent2: '#0E8A74',
      good: '#11734B', warn: '#8A5A00', bad: '#B42318',
      chart: ['#0B5FD9', '#0E8A74', '#D9480F', '#7A4CC2', '#B8860B', '#C2255C', '#2F7EA8', '#5C6B7E'],
      heroFrom: '#DCE9FF', heroTo: '#D5F3EC',
    },
    dark: {
      paper: '#0B0F16', surface: '#121823', well: '#18202D', ink: '#E8EDF4', muted: '#9AA7B8', rule: '#263142',
      accent: '#6AA5FF', accentInk: '#06101F', accentSoft: '#13253F', accent2: '#3CCFB0',
      good: '#4ADE9A', warn: '#F5B547', bad: '#FF7B72',
      chart: ['#6AA5FF', '#3CCFB0', '#FF8A4C', '#B794F6', '#F2C94C', '#F783AC', '#5EC4F0', '#A3B1C2'],
      heroFrom: '#10264A', heroTo: '#0C3A33',
    },
  }),
  style({
    id: 'editorial',
    name: 'Editorial',
    mood: 'Magazine feature: a confident serif, wide margins, oxblood accent, quiet rules.',
    useFor: 'Articles, explainers, essays, case studies, reports people read end to end',
    fonts: { display: 'Fraunces', text: 'Source Serif 4', mono: 'IBM Plex Mono', displayWeight: 600, displayTracking: -0.015 },
    radius: { sm: 2, md: 4, lg: 6 },
    shadow: 'none',
    density: 'airy',
    motif: 'rule',
    light: {
      paper: '#FBFAF7', surface: '#FFFFFF', well: '#F2EFE8', ink: '#1C1915', muted: '#5D564C', rule: '#E2DCD0',
      accent: '#8E1F2F', accentInk: '#FFFFFF', accentSoft: '#F6E6E6', accent2: '#1F5C70',
      good: '#2E6B36', warn: '#8A5A00', bad: '#A12622',
      chart: ['#8E1F2F', '#1F5C70', '#B07A1F', '#4E6B2E', '#6B4C8A', '#C2522D', '#3B7F8F', '#6E675E'],
      heroFrom: '#F3E7DF', heroTo: '#E5EDF0',
    },
    dark: {
      paper: '#14120F', surface: '#1B1814', well: '#221F1A', ink: '#EFE9DF', muted: '#B3AA9C', rule: '#353029',
      accent: '#F08A8F', accentInk: '#1A0A0C', accentSoft: '#3A1D21', accent2: '#79C2D6',
      good: '#8FD19E', warn: '#F2C46D', bad: '#FF8F86',
      chart: ['#F08A8F', '#79C2D6', '#E7B85C', '#A8C97F', '#C3A6E6', '#F59A72', '#7FD0C8', '#B8B0A4'],
      heroFrom: '#2A1A1A', heroTo: '#152429',
    },
  }),
  style({
    id: 'executive',
    name: 'Executive',
    mood: 'Boardroom: deep navy, brass details, a sober serif for titles, dense and orderly.',
    useFor: 'Board updates, financial reviews, investor briefs, strategy decks, executive dashboards',
    fonts: { display: 'Source Serif 4', text: 'IBM Plex Sans', mono: 'IBM Plex Mono', displayWeight: 600, displayTracking: -0.01 },
    radius: { sm: 4, md: 8, lg: 12 },
    shadow: 'lifted',
    density: 'regular',
    motif: 'band',
    light: {
      paper: '#F4F6F9', surface: '#FFFFFF', well: '#E9EDF3', ink: '#0E1B2C', muted: '#4A5668', rule: '#D5DCE6',
      accent: '#153A6B', accentInk: '#FFFFFF', accentSoft: '#E2E9F4', accent2: '#8A6A1F',
      good: '#1D6B42', warn: '#8A5A00', bad: '#A8261E',
      chart: ['#153A6B', '#8A6A1F', '#2F7E8C', '#7C3F58', '#4B7A2E', '#5B5FA8', '#B05A2A', '#6B7787'],
      heroFrom: '#DCE5F2', heroTo: '#F1E8D2',
    },
    dark: {
      paper: '#08111E', surface: '#0F1A2B', well: '#142236', ink: '#E9EEF5', muted: '#A2AFC2', rule: '#22324A',
      accent: '#8FB6EB', accentInk: '#07111F', accentSoft: '#152A47', accent2: '#E2BE68',
      good: '#6FD39C', warn: '#F2C46D', bad: '#FF8F86',
      chart: ['#8FB6EB', '#E2BE68', '#6CC7D4', '#E39AB6', '#9ED07A', '#A9ACF2', '#F2A06E', '#A6B2C4'],
      heroFrom: '#0F2645', heroTo: '#183A66',
    },
  }),
  style({
    id: 'midnight',
    name: 'Midnight',
    mood: 'Night mode first: deep blue-black, glass panels, electric cyan with a magenta glow.',
    useFor: 'Launches, developer tools, AI and tech products, live ops dashboards, event pages',
    fonts: { display: 'Bricolage Grotesque', text: 'IBM Plex Sans', mono: 'JetBrains Mono', displayWeight: 700, displayTracking: -0.025 },
    radius: { sm: 8, md: 16, lg: 24 },
    shadow: 'glow',
    density: 'regular',
    motif: 'glow',
    light: {
      paper: '#F2F5FA', surface: '#FFFFFF', well: '#E6ECF5', ink: '#0A1222', muted: '#4B5870', rule: '#D3DCE9',
      accent: '#006C9C', accentInk: '#FFFFFF', accentSoft: '#DDF0F8', accent2: '#B4237F',
      good: '#11734B', warn: '#8A5A00', bad: '#B42318',
      chart: ['#006C9C', '#B4237F', '#0E8A74', '#C2560F', '#5A4FCF', '#8A7300', '#2F7EA8', '#5C6B7E'],
      heroFrom: '#CDEBF8', heroTo: '#F5D7EC',
    },
    dark: {
      paper: '#060A13', surface: '#0E1524', well: '#131C2F', ink: '#E6EDF8', muted: '#97A4BC', rule: '#1F2B42',
      accent: '#3DD6F5', accentInk: '#03131A', accentSoft: '#0C2A38', accent2: '#F062C0',
      good: '#4ADE9A', warn: '#F5B547', bad: '#FF7B8A',
      chart: ['#3DD6F5', '#F062C0', '#58E6B5', '#FFB35C', '#9D8CFF', '#F5E35C', '#6FB7FF', '#A4AFC2'],
      heroFrom: '#0B2B4A', heroTo: '#3A0F3D',
    },
  }),
  style({
    id: 'aurora',
    name: 'Aurora',
    mood: 'Soft and optimistic: mint, peach and sky gradients, round shapes, friendly grotesque.',
    useFor: 'Consumer products, wellness, education, onboarding, community and event pages',
    fonts: { display: 'Bricolage Grotesque', text: 'Work Sans', mono: 'JetBrains Mono', displayWeight: 650, displayTracking: -0.02 },
    radius: { sm: 10, md: 18, lg: 28 },
    shadow: 'soft',
    density: 'airy',
    motif: 'mesh',
    light: {
      paper: '#F7FAF8', surface: '#FFFFFF', well: '#EDF4F1', ink: '#13201C', muted: '#4D5F59', rule: '#D9E6E1',
      accent: '#0B7A64', accentInk: '#FFFFFF', accentSoft: '#DDF3EC', accent2: '#C2357A',
      good: '#11734B', warn: '#8A5A00', bad: '#B42318',
      chart: ['#0B7A64', '#C2357A', '#2D73C9', '#C2650F', '#7A55C2', '#8A7300', '#178A9A', '#5E6E69'],
      heroFrom: '#C9F2E3', heroTo: '#FFE0CF',
    },
    dark: {
      paper: '#0A1211', surface: '#111C1A', well: '#162321', ink: '#E5F2EE', muted: '#9DB3AC', rule: '#233531',
      accent: '#5EE0C0', accentInk: '#04140F', accentSoft: '#12302A', accent2: '#FF8AC2',
      good: '#4ADE9A', warn: '#F5B547', bad: '#FF7B72',
      chart: ['#5EE0C0', '#FF8AC2', '#7DB5FF', '#FFB066', '#B79BFF', '#E8D45C', '#59D3E3', '#A3B8B1'],
      heroFrom: '#0F3A31', heroTo: '#3A1F2A',
    },
  }),
  style({
    id: 'bold',
    name: 'Bold',
    mood: 'Poster energy: oversized black type, white space, one signal red and a yellow highlight.',
    useFor: 'Announcements, campaigns, pitches, portfolios, anything that must be remembered',
    fonts: { display: 'Bricolage Grotesque', text: 'Public Sans', mono: 'JetBrains Mono', displayWeight: 800, displayTracking: -0.035 },
    radius: { sm: 0, md: 0, lg: 0 },
    shadow: 'none',
    density: 'airy',
    motif: 'band',
    light: {
      paper: '#FFFFFF', surface: '#FFFFFF', well: '#F2F2F0', ink: '#0A0A0A', muted: '#4D4D4D', rule: '#0A0A0A',
      accent: '#D12E1A', accentInk: '#FFFFFF', accentSoft: '#FEF1EE', accent2: '#B08900',
      good: '#11734B', warn: '#8A5A00', bad: '#B42318',
      chart: ['#0A0A0A', '#D12E1A', '#1F5BD1', '#B08900', '#0E8A74', '#8A3FC2', '#6B6B6B', '#C2255C'],
      heroFrom: '#FFE34D', heroTo: '#FFD000',
    },
    dark: {
      paper: '#0A0A0A', surface: '#121212', well: '#1A1A1A', ink: '#FAFAFA', muted: '#B0B0B0', rule: '#FAFAFA',
      accent: '#FF5A43', accentInk: '#0A0A0A', accentSoft: '#3A1410', accent2: '#FFD60A',
      good: '#4ADE9A', warn: '#F5B547', bad: '#FF7B72',
      chart: ['#FAFAFA', '#FF5A43', '#6F9BFF', '#FFD60A', '#3CCFB0', '#C79BFF', '#9E9E9E', '#FF7AA8'],
      heroFrom: '#3D3300', heroTo: '#2B2400',
    },
  }),
  style({
    id: 'paper',
    name: 'Paper',
    mood: 'Printed report: warm ground, ink-blue accent, a literary serif for titles, fine rules.',
    useFor: 'Reports, proposals, briefs, research summaries, documents meant to be printed',
    fonts: { display: 'Literata', text: 'Source Sans 3', mono: 'IBM Plex Mono', displayWeight: 600, displayTracking: -0.01 },
    radius: { sm: 3, md: 6, lg: 10 },
    shadow: 'soft',
    density: 'regular',
    motif: 'rule',
    light: {
      paper: '#F8F6F1', surface: '#FFFFFF', well: '#EFEBE3', ink: '#1D1B17', muted: '#5A554C', rule: '#DED8CC',
      accent: '#1E4D8C', accentInk: '#FFFFFF', accentSoft: '#E3EAF4', accent2: '#946412',
      good: '#2E6B36', warn: '#8A5A00', bad: '#A12622',
      chart: ['#1E4D8C', '#946412', '#2E7D6B', '#9C3B4B', '#5B5296', '#B5651D', '#3C7FA6', '#6E6A60'],
      heroFrom: '#EAE3D3', heroTo: '#DDE6F0',
    },
    dark: {
      paper: '#15140F', surface: '#1C1A15', well: '#23211B', ink: '#ECE7DC', muted: '#B0A898', rule: '#37332A',
      accent: '#8CB4EA', accentInk: '#0B1626', accentSoft: '#1C2B40', accent2: '#E3B862',
      good: '#8FD19E', warn: '#F2C46D', bad: '#FF8F86',
      chart: ['#8CB4EA', '#E3B862', '#79CDB8', '#EB97A6', '#B4ABF0', '#F0A660', '#82C4E8', '#B5AFA2'],
      heroFrom: '#26221A', heroTo: '#1A2433',
    },
  }),
  style({
    id: 'terminal',
    name: 'Terminal',
    mood: 'Engineering console: monospace titles, a fine grid, amber and green status colours.',
    useFor: 'Developer docs, incident reports, CI and infra dashboards, API references, changelogs',
    fonts: { display: 'JetBrains Mono', text: 'IBM Plex Sans', mono: 'JetBrains Mono', displayWeight: 700, displayTracking: -0.02 },
    radius: { sm: 4, md: 6, lg: 8 },
    shadow: 'none',
    density: 'compact',
    motif: 'grid',
    light: {
      paper: '#F4F6F4', surface: '#FFFFFF', well: '#E9EDE9', ink: '#0F1A13', muted: '#4B584F', rule: '#D2DBD4',
      accent: '#0B6B3A', accentInk: '#FFFFFF', accentSoft: '#DDF0E4', accent2: '#A35200',
      good: '#0B6B3A', warn: '#8A5A00', bad: '#B42318',
      chart: ['#0B6B3A', '#A35200', '#1F5BD1', '#B42371', '#6B5BC2', '#8A7300', '#178A9A', '#5B6A60'],
      heroFrom: '#DDEBE1', heroTo: '#F1E6D6',
    },
    dark: {
      paper: '#0A0E0B', surface: '#101611', well: '#151D17', ink: '#DCEFE2', muted: '#93A89A', rule: '#223026',
      accent: '#FFB547', accentInk: '#1A0F00', accentSoft: '#33240C', accent2: '#5BE38F',
      good: '#5BE38F', warn: '#FFB547', bad: '#FF7B72',
      chart: ['#FFB547', '#5BE38F', '#6FB7FF', '#FF7AB8', '#B79BFF', '#E8E35C', '#59D3E3', '#A0B2A6'],
      heroFrom: '#122016', heroTo: '#2A1F0C',
    },
  }),
  style({
    id: 'botanical',
    name: 'Botanical',
    mood: 'Natural and calm: sage and moss greens, clay accents, an elegant serif with italics.',
    useFor: 'Sustainability, food, travel, hospitality, health, nonprofits, lifestyle brands',
    fonts: { display: 'Fraunces', text: 'Work Sans', mono: 'IBM Plex Mono', displayWeight: 500, displayTracking: -0.015 },
    radius: { sm: 8, md: 14, lg: 24 },
    shadow: 'soft',
    density: 'airy',
    motif: 'mesh',
    light: {
      paper: '#F4F6EF', surface: '#FFFFFF', well: '#E8EDE0', ink: '#18211A', muted: '#4F5C50', rule: '#D6DFCF',
      accent: '#2F5D3A', accentInk: '#FFFFFF', accentSoft: '#E0EBDD', accent2: '#A4532A',
      good: '#2E6B36', warn: '#8A5A00', bad: '#A12622',
      chart: ['#2F5D3A', '#A4532A', '#557A2E', '#8A6A1F', '#3E7A7A', '#8A4466', '#6E8A3A', '#6A7266'],
      heroFrom: '#D8E8CF', heroTo: '#F2DFCF',
    },
    dark: {
      paper: '#0E140F', surface: '#141C15', well: '#1A241B', ink: '#E5EDE2', muted: '#A2B19F', rule: '#28352A',
      accent: '#93D3A2', accentInk: '#0A170D', accentSoft: '#1A3020', accent2: '#F0A06A',
      good: '#8FD19E', warn: '#F2C46D', bad: '#FF8F86',
      chart: ['#93D3A2', '#F0A06A', '#B9DB7A', '#E6C066', '#7FD0C8', '#E59AC0', '#C8E08A', '#A8B4A6'],
      heroFrom: '#183020', heroTo: '#33221A',
    },
  }),
  style({
    id: 'sunset',
    name: 'Sunset',
    mood: 'Warm and vivid: coral to amber gradients, deep plum ink, rounded and lively.',
    useFor: 'Marketing pages, creative briefs, social and events, music, food and retail',
    fonts: { display: 'Bricolage Grotesque', text: 'Source Sans 3', mono: 'JetBrains Mono', displayWeight: 750, displayTracking: -0.025 },
    radius: { sm: 8, md: 16, lg: 26 },
    shadow: 'lifted',
    density: 'regular',
    motif: 'mesh',
    light: {
      paper: '#FFF8F3', surface: '#FFFFFF', well: '#FCEDE3', ink: '#2A1424', muted: '#66505E', rule: '#F0DCD0',
      accent: '#BF3A0A', accentInk: '#FFFFFF', accentSoft: '#FDE5D8', accent2: '#B0235E',
      good: '#11734B', warn: '#8A5A00', bad: '#B42318',
      chart: ['#BF3A0A', '#B0235E', '#B37400', '#6E3FB0', '#1F7A8C', '#C2255C', '#4F7A1F', '#7A6470'],
      heroFrom: '#FFD3B8', heroTo: '#FFC2D9',
    },
    dark: {
      paper: '#170C10', surface: '#20121A', well: '#28161F', ink: '#FBEAF0', muted: '#C3A6B5', rule: '#3A2230',
      accent: '#FF8A5B', accentInk: '#200A00', accentSoft: '#3D1C14', accent2: '#FF6FA8',
      good: '#4ADE9A', warn: '#F5B547', bad: '#FF7B72',
      chart: ['#FF8A5B', '#FF6FA8', '#FFC24D', '#B79BFF', '#5CCFE0', '#FF9AC0', '#A8D66B', '#C9B0BD'],
      heroFrom: '#4A1A12', heroTo: '#4A1030',
    },
  }),
  style({
    id: 'nordic',
    name: 'Nordic',
    mood: 'Cool and minimal: fjord blue, pale stone, a light display serif, lots of air.',
    useFor: 'Architecture, design studios, premium products, portfolios, calm reports',
    fonts: { display: 'Instrument Serif', text: 'Public Sans', mono: 'IBM Plex Mono', displayWeight: 400, displayTracking: -0.01 },
    radius: { sm: 2, md: 6, lg: 10 },
    shadow: 'none',
    density: 'airy',
    motif: 'none',
    light: {
      paper: '#F6F7F6', surface: '#FFFFFF', well: '#ECEFEE', ink: '#1A2224', muted: '#525E61', rule: '#DCE1E0',
      accent: '#245E6E', accentInk: '#FFFFFF', accentSoft: '#E0ECEF', accent2: '#8A5A3C',
      good: '#2E6B36', warn: '#8A5A00', bad: '#A12622',
      chart: ['#245E6E', '#8A5A3C', '#5B7A8A', '#6E7F3A', '#7A5A8A', '#3A7A6E', '#A8743A', '#6B7577'],
      heroFrom: '#E3EBEC', heroTo: '#EEE8E1',
    },
    dark: {
      paper: '#0F1415', surface: '#151B1C', well: '#1A2224', ink: '#E6ECEC', muted: '#A1AEAF', rule: '#283234',
      accent: '#86C5D5', accentInk: '#071417', accentSoft: '#183036', accent2: '#DDAA85',
      good: '#8FD19E', warn: '#F2C46D', bad: '#FF8F86',
      chart: ['#86C5D5', '#DDAA85', '#A6C0CE', '#BFD18A', '#C6A8DA', '#86D0BF', '#E8BE85', '#AAB5B6'],
      heroFrom: '#16272B', heroTo: '#2A221C',
    },
  }),
  style({
    id: 'mono',
    name: 'Mono',
    mood: 'Swiss and exact: black on white, a strict grid, one red for what matters.',
    useFor: 'Specs, data-heavy reports, comparisons, documentation, anything that must look neutral',
    fonts: { display: 'Work Sans', text: 'Work Sans', mono: 'IBM Plex Mono', displayWeight: 700, displayTracking: -0.03 },
    radius: { sm: 2, md: 4, lg: 6 },
    shadow: 'none',
    density: 'compact',
    motif: 'rule',
    light: {
      paper: '#FFFFFF', surface: '#FFFFFF', well: '#F3F3F3', ink: '#111111', muted: '#555555', rule: '#DDDDDD',
      accent: '#111111', accentInk: '#FFFFFF', accentSoft: '#EDEDED', accent2: '#D00000',
      good: '#11734B', warn: '#8A5A00', bad: '#B42318',
      chart: ['#111111', '#D00000', '#6B6B6B', '#1F5BD1', '#858585', '#8A5A00', '#3F3F3F', '#C2255C'],
      heroFrom: '#F3F3F3', heroTo: '#E6E6E6',
    },
    dark: {
      paper: '#0D0D0D', surface: '#141414', well: '#1B1B1B', ink: '#F2F2F2', muted: '#ABABAB', rule: '#333333',
      accent: '#F2F2F2', accentInk: '#0D0D0D', accentSoft: '#262626', accent2: '#FF5C5C',
      good: '#4ADE9A', warn: '#F5B547', bad: '#FF7B72',
      chart: ['#F2F2F2', '#FF5C5C', '#A3A3A3', '#7AA7FF', '#6B6B6B', '#F5B547', '#D4D4D4', '#FF7AA8'],
      heroFrom: '#1B1B1B', heroTo: '#262626',
    },
  }),
]

export const DESIGN_STYLE_IDS = DESIGN_STYLES.map(s => s.id) as readonly DesignStyleId[]

export function isDesignStyleId(value: unknown): value is DesignStyleId {
  return typeof value === 'string' && (DESIGN_STYLE_IDS as readonly string[]).includes(value)
}

export function getDesignStyle(id: string): DesignStyle | undefined {
  const key = id.trim().toLowerCase()
  return DESIGN_STYLES.find(s => s.id === key || s.name.toLowerCase() === key)
}

// ── Fonts ────────────────────────────────────────────────────────────────────

const SERIF_FALLBACK = 'Georgia, "Times New Roman", serif'
const SANS_FALLBACK = '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'
const MONO_FALLBACK = 'ui-monospace, Menlo, Consolas, monospace'

/** The kit's font files per family: [file, style, weight range]. Kept in step with `resources/artifact-kit/fonts`. */
export const DESIGN_KIT_FONT_FILES: Readonly<Record<string, ReadonlyArray<readonly [string, 'normal' | 'italic', string]>>> = {
  'Fraunces': [['fraunces-latin-wght-normal.woff2', 'normal', '100 900'], ['fraunces-latin-wght-italic.woff2', 'italic', '100 900']],
  'Instrument Serif': [['instrument-serif-latin-400-normal.woff2', 'normal', '400'], ['instrument-serif-latin-400-italic.woff2', 'italic', '400']],
  'Bricolage Grotesque': [['bricolage-grotesque-latin-wght-normal.woff2', 'normal', '200 800']],
  'IBM Plex Sans': [['ibm-plex-sans-latin-wght-normal.woff2', 'normal', '100 700'], ['ibm-plex-sans-latin-wght-italic.woff2', 'italic', '100 700']],
  'Source Sans 3': [['source-sans-3-latin-wght-normal.woff2', 'normal', '200 900'], ['source-sans-3-latin-wght-italic.woff2', 'italic', '200 900']],
  'Public Sans': [['public-sans-latin-wght-normal.woff2', 'normal', '100 900'], ['public-sans-latin-wght-italic.woff2', 'italic', '100 900']],
  'Work Sans': [['work-sans-latin-wght-normal.woff2', 'normal', '100 900'], ['work-sans-latin-wght-italic.woff2', 'italic', '100 900']],
  'Atkinson Hyperlegible Next': [['atkinson-hyperlegible-next-latin-wght-normal.woff2', 'normal', '200 800'], ['atkinson-hyperlegible-next-latin-wght-italic.woff2', 'italic', '200 800']],
  'Source Serif 4': [['source-serif-4-latin-wght-normal.woff2', 'normal', '200 900'], ['source-serif-4-latin-wght-italic.woff2', 'italic', '200 900']],
  'Literata': [['literata-latin-wght-normal.woff2', 'normal', '200 900'], ['literata-latin-wght-italic.woff2', 'italic', '200 900']],
  'JetBrains Mono': [['jetbrains-mono-latin-wght-normal.woff2', 'normal', '100 800'], ['jetbrains-mono-latin-wght-italic.woff2', 'italic', '100 800']],
  'IBM Plex Mono': [['ibm-plex-mono-latin-400-normal.woff2', 'normal', '400'], ['ibm-plex-mono-latin-500-normal.woff2', 'normal', '500'], ['ibm-plex-mono-latin-700-normal.woff2', 'normal', '700'], ['ibm-plex-mono-latin-400-italic.woff2', 'italic', '400']],
}

const SERIF_FAMILIES = new Set(['Fraunces', 'Instrument Serif', 'Source Serif 4', 'Literata'])
const MONO_FAMILIES = new Set(['JetBrains Mono', 'IBM Plex Mono'])

/** The CSS `font-family` value for a kit family, with its fallbacks. */
export function designFontStack(family: string): string {
  const fallback = MONO_FAMILIES.has(family) ? MONO_FALLBACK : SERIF_FAMILIES.has(family) ? SERIF_FALLBACK : SANS_FALLBACK
  return `"${family}", ${fallback}`
}

/** The kit families a style uses, once each. */
export function designStyleFamilies(s: DesignStyle): string[] {
  return [...new Set([s.fonts.display, s.fonts.text, s.fonts.mono])]
}

// ── CSS ──────────────────────────────────────────────────────────────────────

const MOTIF_IMAGE: Record<DesignStyleMotif, string> = {
  mesh: 'var(--mesh)',
  glow: 'var(--glow)',
  grid: 'linear-gradient(color-mix(in srgb, var(--rule) 60%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--rule) 60%, transparent) 1px, transparent 1px)',
  dots: 'radial-gradient(var(--rule) 1.2px, transparent 1.2px)',
  band: 'linear-gradient(180deg, var(--accent-soft) 0, var(--accent-soft) 6px, transparent 6px)',
  rule: 'none',
  none: 'none',
}

const SPACING: Record<DesignStyle['density'], number> = { compact: 0.85, regular: 1, airy: 1.18 }

/** The style's three shadows in one theme, as CSS `box-shadow` values. */
export function designStyleShadows(s: DesignStyle, theme: 'light' | 'dark'): { sm: string; md: string; lg: string } {
  const c = theme === 'light' ? s.light : s.dark
  const ink = theme === 'light' ? '16 24 40' : '0 0 0'
  const hex = c.accent.replace('#', '')
  const accentRgb = `${parseInt(hex.slice(0, 2), 16)} ${parseInt(hex.slice(2, 4), 16)} ${parseInt(hex.slice(4, 6), 16)}`
  const a = theme === 'light' ? 1 : 2.2
  switch (s.shadow) {
    case 'none':
      return { sm: 'none', md: 'none', lg: 'none' }
    case 'soft':
      return {
        sm: `0 1px 2px rgb(${ink} / ${0.05 * a})`,
        md: `0 1px 2px rgb(${ink} / ${0.04 * a}), 0 4px 12px rgb(${ink} / ${0.06 * a})`,
        lg: `0 2px 4px rgb(${ink} / ${0.04 * a}), 0 12px 32px rgb(${ink} / ${0.09 * a})`,
      }
    case 'lifted':
      return {
        sm: `0 1px 2px rgb(${ink} / ${0.08 * a})`,
        md: `0 2px 4px rgb(${ink} / ${0.06 * a}), 0 8px 20px rgb(${ink} / ${0.1 * a})`,
        lg: `0 4px 8px rgb(${ink} / ${0.06 * a}), 0 20px 48px rgb(${ink} / ${0.14 * a})`,
      }
    case 'glow':
      return {
        sm: `0 1px 2px rgb(${ink} / ${0.08 * a})`,
        md: `0 0 0 1px rgb(${accentRgb} / ${theme === 'light' ? 0.08 : 0.16}), 0 8px 24px rgb(${ink} / ${0.08 * a})`,
        lg: `0 0 0 1px rgb(${accentRgb} / ${theme === 'light' ? 0.1 : 0.2}), 0 16px 48px rgb(${accentRgb} / ${theme === 'light' ? 0.14 : 0.22})`,
      }
  }
}

function hexToRgb(hex: string): string {
  const h = hex.replace('#', '')
  return `${parseInt(h.slice(0, 2), 16)} ${parseInt(h.slice(2, 4), 16)} ${parseInt(h.slice(4, 6), 16)}`
}

/** The colour custom properties of one theme. */
function colorTokens(s: DesignStyle, theme: 'light' | 'dark'): string[] {
  const c = theme === 'light' ? s.light : s.dark
  const sh = designStyleShadows(s, theme)
  const soft = (hex: string, pct: number) => `color-mix(in srgb, ${hex} ${pct}%, ${c.surface})`
  const lines = [
    `color-scheme: ${theme};`,
    `--paper: ${c.paper};`,
    `--surface: ${c.surface};`,
    `--well: ${c.well};`,
    `--ink: ${c.ink};`,
    `--ink-muted: ${c.muted};`,
    `--rule: ${c.rule};`,
    `--accent: ${c.accent};`,
    `--accent-ink: ${c.accentInk};`,
    `--accent-soft: ${c.accentSoft};`,
    `--accent-2: ${c.accent2};`,
    `--good: ${c.good};`,
    `--good-soft: ${soft(c.good, theme === 'light' ? 12 : 18)};`,
    `--warn: ${c.warn};`,
    `--warn-soft: ${soft(c.warn, theme === 'light' ? 14 : 18)};`,
    `--bad: ${c.bad};`,
    `--bad-soft: ${soft(c.bad, theme === 'light' ? 12 : 18)};`,
    `--focus: ${c.accent};`,
    ...c.chart.map((value, i) => `--chart-${i + 1}: ${value};`),
    `--hero-from: ${c.heroFrom};`,
    `--hero-to: ${c.heroTo};`,
    `--hero: linear-gradient(135deg, ${c.heroFrom} 0%, ${c.heroTo} 100%);`,
    `--mesh: radial-gradient(60% 80% at 10% 0%, rgb(${hexToRgb(c.heroFrom)} / ${theme === 'light' ? 0.9 : 0.75}) 0%, transparent 70%), radial-gradient(50% 70% at 95% 10%, rgb(${hexToRgb(c.heroTo)} / ${theme === 'light' ? 0.9 : 0.7}) 0%, transparent 70%), radial-gradient(40% 60% at 60% 100%, rgb(${hexToRgb(c.accentSoft)} / 0.9) 0%, transparent 70%);`,
    `--glow: radial-gradient(50% 60% at 20% 0%, rgb(${hexToRgb(c.accent)} / ${theme === 'light' ? 0.14 : 0.22}) 0%, transparent 70%), radial-gradient(40% 50% at 90% 20%, rgb(${hexToRgb(c.accent2)} / ${theme === 'light' ? 0.1 : 0.2}) 0%, transparent 70%);`,
    `--glass: rgb(${hexToRgb(c.surface)} / ${theme === 'light' ? 0.72 : 0.6});`,
    `--shadow-sm: ${sh.sm};`,
    `--shadow-md: ${sh.md};`,
    `--shadow-lg: ${sh.lg};`,
  ]
  return lines
}

/** The style's stylesheet: faces, tokens in light, then dark for the system preference and for `data-theme`. */
export function designStyleCss(s: DesignStyle): string {
  const k = SPACING[s.density]
  const px = (n: number) => `${Math.round(n * k)}px`
  const faces = designStyleFamilies(s).flatMap(family =>
    (DESIGN_KIT_FONT_FILES[family] ?? []).map(([file, fontStyle, weight]) => [
      '@font-face {',
      `\tfont-family: "${family}";`,
      `\tfont-style: ${fontStyle};`,
      `\tfont-weight: ${weight};`,
      '\tfont-display: swap;',
      `\tsrc: url(../fonts/${file}) format("woff2");`,
      '}',
    ].join('\n')),
  )
  const statics = [
    `--style: "${s.id}";`,
    `--font-display: ${designFontStack(s.fonts.display)};`,
    `--font-text: ${designFontStack(s.fonts.text)};`,
    `--font-mono: ${designFontStack(s.fonts.mono)};`,
    `--display-weight: ${s.fonts.displayWeight};`,
    `--display-tracking: ${s.fonts.displayTracking}em;`,
    `--radius-sm: ${s.radius.sm}px;`,
    `--radius-md: ${s.radius.md}px;`,
    `--radius-lg: ${s.radius.lg}px;`,
    `--radius-pill: ${s.radius.md === 0 ? 0 : 999}px;`,
    `--space-1: ${px(4)};`,
    `--space-2: ${px(8)};`,
    `--space-3: ${px(12)};`,
    `--space-4: ${px(16)};`,
    `--space-5: ${px(24)};`,
    `--space-6: ${px(32)};`,
    `--space-7: ${px(48)};`,
    `--space-8: ${px(64)};`,
    `--space-9: ${px(96)};`,
    `--border-width: ${s.id === 'bold' ? 2 : 1}px;`,
    `--motif: ${MOTIF_IMAGE[s.motif]};`,
    `--motif-size: ${s.motif === 'grid' ? '40px 40px' : s.motif === 'dots' ? '18px 18px' : 'auto'};`,
  ]
  const indent = (lines: string[], depth: number) => lines.map(line => `${'\t'.repeat(depth)}${line}`).join('\n')
  return `/*
 * Nexgile design style "${s.name}" (kit:styles/${s.id}.css, ART-52). ${s.mood}
 * Use it for: ${s.useFor}.
 * Link it with kit:ui.css. Written from packages/shared/src/artifacts/design-styles.ts by
 * scripts/build-design-kit.ts: do not edit by hand.
 */

${faces.join('\n\n')}

:root {
${indent(statics, 1)}
${indent(colorTokens(s, 'light'), 1)}
}

@media (prefers-color-scheme: dark) {
	:root:not([data-theme="light"]) {
${indent(colorTokens(s, 'dark'), 2)}
	}
}

:root[data-theme="dark"] {
${indent(colorTokens(s, 'dark'), 1)}
}
`
}

/** The kit path of a style's stylesheet. */
export const designStyleFile = (id: DesignStyleId): string => `styles/${id}.css`

/** The styles as a Markdown table for the agent's design brief (ART-54). */
export function designStylesCatalogMarkdown(): string {
  return [
    '| Style | Feel | Use it for | Type |',
    '| --- | --- | --- | --- |',
    ...DESIGN_STYLES.map(s => `| \`${s.id}\` | ${s.mood} | ${s.useFor} | ${s.fonts.display === s.fonts.text ? s.fonts.text : `${s.fonts.display} / ${s.fonts.text}`} |`),
  ].join('\n')
}

/**
 * The styles as the html design brief lists them: what each feels like and is for, without its fonts
 * (the style's card, `create_artifact { type: "html", style }`, has them), so the brief has room for
 * its palette and figures rules under `PAGE_QUICKSTART_MAX_BYTES`.
 */
export function designStylesBriefMarkdown(): string {
  return [
    '| Style | Feel | Use it for |',
    '| --- | --- | --- |',
    ...DESIGN_STYLES.map(s => `| \`${s.id}\` | ${s.mood} | ${s.useFor} |`),
  ].join('\n')
}
