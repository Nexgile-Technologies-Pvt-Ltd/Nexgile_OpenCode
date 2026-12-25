// Runs a script in a page of Chromium and prints what its function `runCases` returns. Started with Node.js by cases.test.ts, because
// Playwright does not always start a browser under Bun. Ends with 3 where no Chromium is installed.
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const [script, list] = process.argv.slice(2)
let browser
try {
  browser = await chromium.launch()
} catch (error) {
  if (!String(error).includes("Executable doesn't exist")) throw error
  process.exit(3)
}
const page = await browser.newPage()
await page.addScriptTag({ content: readFileSync(script, 'utf8') })
const found = await page.evaluate((cases) => ({ differences: window.runCases(cases), agent: navigator.userAgent }), JSON.parse(readFileSync(list, 'utf8')))
await browser.close()
console.log(JSON.stringify(found))
