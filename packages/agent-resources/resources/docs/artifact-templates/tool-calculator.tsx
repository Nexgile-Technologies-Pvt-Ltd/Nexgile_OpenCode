// @style nordic
import { useMemo, useState } from 'react'
import { Clock, PiggyBank, TrendingUp } from 'lucide-react'
import { Callout, Card, Field, Grid, Input, Kpi, Kpis, LineChart, Section, Slider, Stack, Switch } from '@nexgile/ui'

const money = (value: number) => `${value < 0 ? '-' : ''}$${Math.round(Math.abs(value)).toLocaleString('en-US')}`
const thousands = (value: number) => (value === 0 ? '$0' : `${value < 0 ? '-' : ''}$${Math.round(Math.abs(value) / 1000)}k`)
const WEEKS_A_MONTH = 52 / 12

/** A box's text as a number, or null when it is not a number in range. `1,000` is a thousand, and `2,50` is refused: a box of type "number" would make 250 of it. */
function parse(text: string, min: number, max: number): number | null {
  const value = Number(text.replace(/,(?=\d{3}\b)/g, ''))
  return text.trim() !== '' && Number.isFinite(value) && value >= min && value <= max ? value : null
}

export default function App() {
  const [people, setPeople] = useState(12)
  const [hours, setHours] = useState(3)
  const [rateText, setRateText] = useState('65')
  const [priceText, setPriceText] = useState('29')
  const [setup, setSetup] = useState(true)

  const rate = parse(rateText, 1, 1000)
  const price = parse(priceText, 0, 500)

  const result = useMemo(() => {
    if (rate === null || price === null) return null
    const saved = people * hours * WEEKS_A_MONTH * rate
    const cost = people * price
    const setupCost = setup ? people * 4 * rate : 0
    const months = Array.from({ length: 12 }, (_, index) => ({
      month: `M${index + 1}`,
      net: Math.round((saved - cost) * (index + 1) - setupCost),
    }))
    const monthlyNet = saved - cost
    const payback = monthlyNet > 0 ? Math.ceil(setupCost / monthlyNet) : null
    return { saved, cost, yearNet: months[11]!.net, payback, months }
  }, [people, hours, rate, price, setup])

  return (
    <Section
      eyebrow="Calculator"
      title="What the tool saves your team"
      description="Move the sliders to your team's numbers: the results change as you go."
    >
      <Grid cols={2} gap={6} style={{ alignItems: 'start' }}>
        <Card title="Your team" description="Example values: change them to yours.">
          <Stack gap={5}>
            <Field label="People who use it" hint={`${people} people`}>
              <Slider min={1} max={100} value={people} onValueChange={setPeople} valueText={value => `${value} people`} />
            </Field>
            <Field label="Hours each saves a week" hint={`${hours} hours a week`}>
              <Slider min={0.5} max={10} step={0.5} value={hours} onValueChange={setHours} valueText={value => `${value} hours a week`} />
            </Field>
            <Field label="Cost of an hour" hint="Salary plus overheads." error={rate === null ? 'Write a number from 1 to 1,000.' : undefined}>
              <Input className="ui-num" inputMode="decimal" prefix="$" suffix="an hour" value={rateText} onChange={event => setRateText(event.currentTarget.value)} />
            </Field>
            <Field label="Price per person" error={price === null ? 'Write a number from 0 to 500.' : undefined}>
              <Input className="ui-num" inputMode="decimal" prefix="$" suffix="a month" value={priceText} onChange={event => setPriceText(event.currentTarget.value)} />
            </Field>
            <Switch label="Count 4 hours of setup per person" checked={setup} onCheckedChange={setSetup} />
          </Stack>
        </Card>

        <Stack gap={5}>
          {result ? (
            <>
              <Kpi
                label="Net in the first year"
                value={money(result.yearNet)}
                icon={<PiggyBank size={16} aria-hidden="true" />}
                variant="accent"
                foot={`after ${money(result.cost * 12)} in seats${setup ? ' and setup' : ''}`}
              />
              <Kpis min={180}>
                <Kpi label="Saved each month" value={money(result.saved)} icon={<Clock size={16} aria-hidden="true" />} foot={`${Math.round(people * hours * WEEKS_A_MONTH)} hours`} />
                <Kpi
                  label="Pays for itself"
                  value={result.payback === null ? 'Never' : result.payback <= 1 ? 'Month 1' : `Month ${result.payback}`}
                  icon={<TrendingUp size={16} aria-hidden="true" />}
                  foot={result.payback === null ? 'costs more than it saves' : 'counting setup'}
                />
              </Kpis>
              <Card title="Net saving over the first year" description="What is left each month after seats and setup, added up.">
                <LineChart label="Net saving by month, first year" data={result.months} x="month" series={[{ key: 'net', label: 'Net saving' }]} valueFormat={thousands} height={240} />
              </Card>
            </>
          ) : (
            <Callout tone="warn" title="Fix the values on the left">
              The results show again once every box holds a number in range.
            </Callout>
          )}
          <Callout tone="neutral" title="Assumptions">
            A month has {WEEKS_A_MONTH.toFixed(2)} working weeks. Hours saved are valued at the cost of an hour. Seats are paid monthly from the first month.
          </Callout>
        </Stack>
      </Grid>
    </Section>
  )
}
