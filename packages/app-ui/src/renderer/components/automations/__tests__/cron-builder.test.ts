/** The schedule form says of a schedule either when it runs or what is wrong with it, never both. */
import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'

// a provider, and not `initReactI18next`: every file runs in one process, and others show the keys of their texts
setupI18n()

async function form(value: string, timezone?: string) {
  const { createElement } = await import('react')
  const { I18nextProvider } = await import('react-i18next')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { CronBuilder } = await import('../CronBuilder')
  return renderToStaticMarkup(createElement(I18nextProvider, { i18n }, createElement(CronBuilder, { value, timezone })))
}

describe('CronBuilder', () => {
  test('a schedule that runs: its words and its next runs in the task\'s zone, and no error', async () => {
    const html = await form('30 9 * * MON', 'Asia/Kolkata')
    expect(html).toContain('Mondays at 09:30')
    expect(html).toMatch(/Mon, \w+ \d+(, \d+)? 09:30/)
    expect(html).not.toContain('never runs')
  })

  test('a schedule that cannot run says why, and no longer reads as a time', async () => {
    const wrong = await form('99 9 * * *')
    expect(wrong).toContain('cannot be &quot;99&quot;. It takes 0 to 59')
    expect(wrong).not.toContain('09:99')
    expect(await form('0 0 31 2 *')).toContain('This schedule never runs')
    expect(await form('0 9 * *')).toContain('Schedule needs 5 parts')
  })

  test('each of the five fields has its label', async () => {
    const html = await form('0 9 * * *')
    for (const label of ['Minute', 'Hour', 'Day', 'Month', 'Weekday']) expect(html).toMatch(new RegExp(`<label[^>]*><span[^>]*>${label}</span><input`))
  })
})
