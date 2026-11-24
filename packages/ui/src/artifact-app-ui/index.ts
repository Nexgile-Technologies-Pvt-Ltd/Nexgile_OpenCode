/**
 * `@nexgile/ui` for app artifacts (ART-69, #311): React components drawn with the classes of kit:ui.css,
 * so the design style an app is built in (one of the twelve, ART-52) sets every colour, font and radius,
 * in light and dark, and an `app` and an `html` page in the same style look the same.
 *
 * Built into the kit as `kit:app/nexgile-ui.mjs` by scripts/artifact-kit-app.ts (React, ReactDOM and
 * Recharts stay outside it, as the kit's own modules), typed by `kit:app/nexgile-ui.d.ts`. It imports
 * only `react`, `react-dom` and `recharts`, and does nothing when it loads. An app writes:
 *
 *   import { Card, Button, Tabs, LineChart } from '@nexgile/ui'
 *
 * This folder is the module's source, not part of the desktop app: nothing in packages/ui imports it.
 */
export * from './layout'
export * from './content'
export * from './inputs'
export * from './overlays'
export * from './toast'
export * from './charts'
