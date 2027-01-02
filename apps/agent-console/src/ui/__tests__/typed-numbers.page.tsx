/** The fields of the Console that take a number, for typed-numbers.browser.test.ts. What they hand on stands on the page. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../i18n/all.ts'
import { NumberField } from '../../models/pages/Values.tsx'
import { SeverityFields } from '../../quality/pages/SeverityFields.tsx'
import type { ScaleOfJudge, UpTo } from '../../quality/words.ts'
import { ConsoleProvider, createConsole } from '../../state/console.tsx'

const SCALE: ScaleOfJudge = { least: 0, most: 100, goodFrom: 80 }

function Page() {
  const [temperature, setTemperature] = useState(0.7)
  const [slowAfter, setSlowAfter] = useState(20)
  const [limits, setLimits] = useState<UpTo | undefined>({ critical: 10 })
  return (
    <>
      <NumberField label="temperature" value={temperature} least={0} most={2} step={0.05} digits={2} onChange={setTemperature} />
      <NumberField label="slow" value={slowAfter} least={1} most={2000} step={1} onChange={setSlowAfter} />
      <SeverityFields title="Kind" scale={SCALE} value={limits} ofPackage={null} proposed={null} onChange={setLimits} />
      <output>{JSON.stringify({ temperature, slowAfter, limits })}</output>
    </>
  )
}
createRoot(document.getElementById('root')!).render(
  <ConsoleProvider console={createConsole({ base: 'http://app.test/', build: '', window })}>
    <Page />
  </ConsoleProvider>,
)
