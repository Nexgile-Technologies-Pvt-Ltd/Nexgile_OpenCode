/**
 * The fonts that are drawn with here (SGN-3): Google's Noto fonts, which are in the image, so nothing is loaded from the
 * network. They cover Latin, Greek, Cyrillic, Devanagari, Arabic, Japanese (with its Han characters) and emoji in one colour. A Word
 * file names fonts of the reader's computer instead (`word-styles.ts`).
 *
 * Chinese and Korean fonts are left out: 10 to 15 MB each for text this product has not had yet; so are the scripts with
 * a font of their own, such as Hebrew and Thai. A diagram with such letters is shown as its source (`diagrams.ts`,
 * `NO_FONT`); adding a package, a line here and the script there brings them.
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
  emoji: '@expo-google-fonts/noto-emoji/400Regular/NotoEmoji_400Regular.ttf',
} as const
export type FontFile = keyof typeof FILES
export const FONT_FILES = Object.keys(FILES) as FontFile[]

/** The bytes of a font file. */
export const fontBytes = async (font: FontFile): Promise<Uint8Array> => Bun.file(require.resolve(FILES[font])).bytes()
