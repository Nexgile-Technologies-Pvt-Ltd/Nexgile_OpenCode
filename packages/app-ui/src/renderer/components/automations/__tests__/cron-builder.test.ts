/** The schedule form says of a schedule either when it runs or what is wrong with it, never both. */
import { describe, expect, test } from 'bun:test'

async function form(value: string, timezone?: string) {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { CronBuilder } = await import('../CronBuilder')
  return renderToStaticMarkup(createElement(CronBuilder, { value, timezone }))
}

describe('CronBuilder', () => {
  test('a schedule that runs: its words and its next runs in the task\'s zone, and no error', async () => {
    const html = await form('30 9 * * MON', 'Asia/Kolkata')
    expect(html).toContain('Mondays at 09:30')
    expect(html).toMatch(/Mon, \w+ \d+(, \d+)? 09:30/)
    expect(html).not.toContain('automations.cron.')
  })

  test('a schedule that cannot run says why, and no longer reads as a time', async () => {
    const wrong = await form('99 9 * * *')
    expect(wrong).toContain('automations.cron.badField')
    expect(wrong).not.toContain('09:99')
    expect(await form('0 0 31 2 *')).toContain('automations.cron.neverRuns')
    expect(await form('0 9 * *')).toContain('automations.cron.needsParts')
  })

  test('each of the five fields has its label', async () => {
    const html = await form('0 9 * * *')
    for (const label of ['Minute', 'Hour', 'Day', 'Month', 'Weekday']) expect(html).toMatch(new RegExp(`<label[^>]*><span[^>]*>${label}</span><input`))
  })
})
