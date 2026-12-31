/** The rules about what agents speak, and about texts without sense (GRD-5), in words. In the browser: apps/agent-console/e2e/package-rules.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { textsOf } from '../../i18n/index.ts'
import { heldAs, percentIn, saysIn, type TopicList } from '../FitRules.tsx'
import { linesOfPackage } from '../PackageRules.tsx'
