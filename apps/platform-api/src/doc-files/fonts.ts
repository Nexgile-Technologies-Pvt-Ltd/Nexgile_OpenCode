/**
 * The fonts that are drawn with here (SGN-3): Google's Noto fonts, which are in the image, so nothing is loaded from the
 * network. They cover Latin, Greek, Cyrillic, Devanagari, Arabic, Japanese, Chinese and emoji in one colour. A Word
 * file names fonts of the reader's computer instead (`word-styles.ts`).
 *
 * The Chinese font has the simplified characters, which the Japanese one lacks, and the traditional ones. A character
 * that both have is drawn differently in the two languages, so the text's own comes first (`eastAsianFirst`).
 *
 * The Korean font is left out: 10 MB for text this product has not had yet; so are the scripts with a font of their
 * own, such as Hebrew and Thai. A diagram with such letters is shown as its source (`diagrams.ts`, `NO_FONT`); adding a
 * package, a line here and the script there brings them.
 */
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

const FILES = {
  sans: '@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf',
  sansBold: '@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf',
  sansItalic: '@expo-google-fonts/noto-sans/400Regular_Italic/NotoSans_400Regular_Italic.ttf',
  sansBoldItalic: '@expo-google-fonts/noto-sans/700Bold_Italic/NotoSans_700Bold_Italic.ttf',
  mono: '@expo-google-fonts/noto-sans-mono/400Regular/NotoSansMono_400Regular.ttf',
  arabic: '@expo-google-fonts/noto-sans-arabic/400Regular/NotoSansArabic_400Regular.ttf',
  arabicBold: '@expo-google-fonts/noto-sans-arabic/700Bold/NotoSansArabic_700Bold.ttf',
  japanese: '@expo-google-fonts/noto-sans-jp/400Regular/NotoSansJP_400Regular.ttf',
  japaneseBold: '@expo-google-fonts/noto-sans-jp/700Bold/NotoSansJP_700Bold.ttf',
  chinese: '@expo-google-fonts/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf',
  chineseBold: '@expo-google-fonts/noto-sans-sc/700Bold/NotoSansSC_700Bold.ttf',
  emoji: '@expo-google-fonts/noto-emoji/400Regular/NotoEmoji_400Regular.ttf',
  symbols: '@expo-google-fonts/noto-sans-symbols-2/400Regular/NotoSansSymbols2_400Regular.ttf',
  // Arabic in a PDF: Noto's own draws a letter and its dots apart, and the text that is read back has the letter twice
  naskh: '@expo-google-fonts/amiri/400Regular/Amiri_400Regular.ttf',
  naskhBold: '@expo-google-fonts/amiri/700Bold/Amiri_700Bold.ttf',
} as const
export type FontFile = keyof typeof FILES
/** What the diagrams are drawn with. */
export const DIAGRAM_FONTS = ['sans', 'sansBold', 'sansItalic', 'sansBoldItalic', 'mono', 'arabic', 'arabicBold', 'japanese', 'japaneseBold', 'chinese', 'chineseBold', 'emoji'] as const satisfies readonly FontFile[]
/** What a PDF is set with. */
export const PDF_FONTS = ['sans', 'sansBold', 'sansItalic', 'sansBoldItalic', 'mono', 'naskh', 'naskhBold', 'japanese', 'japaneseBold', 'chinese', 'chineseBold', 'symbols', 'emoji'] as const satisfies readonly FontFile[]

/** The families for Han characters, the one of the text's language first; Japanese where the text does not tell. */
export const eastAsianFirst = (language: 'ja' | 'ko' | 'zh' | null): readonly ['Noto Sans JP', 'Noto Sans SC'] | readonly ['Noto Sans SC', 'Noto Sans JP'] =>
  language === 'zh' ? ['Noto Sans SC', 'Noto Sans JP'] : ['Noto Sans JP', 'Noto Sans SC']

/** The bytes of a font file. */
export const fontBytes = async (font: FontFile): Promise<Uint8Array> => Bun.file(require.resolve(FILES[font])).bytes()

/** The text has letters that no font here has (`PDF_FONTS`): the PDF would show empty boxes for them. */
export class NoFont extends Error {
  constructor() {
    super('the text has letters that the PDF has no font for')
    this.name = 'NoFont'
  }
}
