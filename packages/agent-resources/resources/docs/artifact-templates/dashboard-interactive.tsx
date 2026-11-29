// @style midnight
import { useMemo, useState } from 'react'
import { Filter } from 'lucide-react'
import { Badge, BarChart, Card, Field, Grid, Kpi, Kpis, LineChart, PieChart, RadioGroup, Row, Section, Select, Stack, Switch, Table } from '@nexgile/ui'

type Region = 'north' | 'south' | 'east' | 'west'
const REGIONS: Record<Region, string> = { north: 'North', south: 'South', east: 'East', west: 'West' }

// Example data: replace with the person's own numbers (revenue in $k, by month and region)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const REVENUE: Record<Region, number[]> = {
  north: [118, 122, 131, 128, 140, 146, 151, 149, 158, 166, 171, 184],
  south: [96, 94, 101, 108, 104, 112, 118, 121, 119, 127, 133, 138],
  east: [74, 79, 83, 88, 91, 90, 97, 103, 108, 112, 109, 121],
  west: [52, 55, 54, 60, 63, 68, 66, 71, 75, 79, 84, 88],
}
const LAST_YEAR_SHARE = 0.86
const PRODUCTS = [
  { product: 'Platform', share: 0.46 },
  { product: 'Add-ons', share: 0.22 },
  { product: 'Services', share: 0.19 },
  { product: 'Training', share: 0.13 },
]
const CHANNELS = [
  { channel: 'Direct', share: 0.52 },
  { channel: 'Partners', share: 0.31 },
  { channel: 'Online', share: 0.17 },
]
interface Account {
  name: string
  region: Region
  revenue: number
  growth: number
}
const ACCOUNTS: Account[] = [
  { name: 'Northwind Labs', region: 'north', revenue: 212, growth: 0.18 },
  { name: 'Harbor Freight Co', region: 'south', revenue: 168, growth: 0.07 },
  { name: 'Fernwood Studio', region: 'east', revenue: 141, growth: -0.04 },
  { name: 'Quarry & Co', region: 'west', revenue: 96, growth: 0.22 },
  { name: 'Alder Health', region: 'north', revenue: 154, growth: 0.11 },
  { name: 'Brightline Retail', region: 'south', revenue: 122, growth: -0.09 },
  { name: 'Cobalt Systems', region: 'east', revenue: 109, growth: 0.15 },
]

const PERIODS = { q4: { label: 'Last quarter', months: 3 }, h2: { label: 'Last 6 months', months: 6 }, year: { label: 'Year', months: 12 } } as const
type Period = keyof typeof PERIODS

const k = (value: number) => `$${Math.round(value).toLocaleString('en-US')}k`
const percent = (value: number) => `${value > 0 ? '+' : ''}${(value * 100).toFixed(1)}%`

export default function App() {
  const [region, setRegion] = useState<'all' | Region>('all')
  const [period, setPeriod] = useState<Period>('year')
  const [compare, setCompare] = useState(false)

  const view = useMemo(() => {
    const regions = region === 'all' ? (Object.keys(REGIONS) as Region[]) : [region]
    const months = PERIODS[period].months
    const from = MONTHS.length - months
    const trend = MONTHS.slice(from).map((month, index) => {
      const revenue = regions.reduce((sum, each) => sum + REVENUE[each][from + index]!, 0)
      return { month, revenue, lastYear: Math.round(revenue * LAST_YEAR_SHARE) }
    })
    const total = trend.reduce((sum, row) => sum + row.revenue, 0)
    const first = trend[0]!.revenue
    const last = trend[trend.length - 1]!.revenue
    const accounts = ACCOUNTS.filter(account => region === 'all' || account.region === region)
    return {
      trend,
      total,
      average: total / months,
      growth: (last - first) / first,
      vsLastYear: 1 / LAST_YEAR_SHARE - 1,
      products: PRODUCTS.map(row => ({ product: row.product, revenue: Math.round(total * row.share) })),
      channels: CHANNELS.map(row => ({ channel: row.channel, revenue: Math.round(total * row.share) })),
      accounts,
    }
  }, [region, period])

  const scope = `${region === 'all' ? 'All regions' : REGIONS[region]}, ${PERIODS[period].label.toLowerCase()}`

  return (
    <Section tight eyebrow="Sales" title="Revenue dashboard" description="Pick a region and a period: every figure, chart and row below follows.">
      <Stack gap={6}>
        <Card variant="flat">
          <Row justify="between" gap={5} style={{ alignItems: 'flex-end' }}>
            <Row gap={5} style={{ alignItems: 'flex-end' }}>
              <div style={{ width: 200, maxWidth: '100%' }}>
                <Field label="Region">
                  <Select
                    value={region}
                    onValueChange={value => setRegion(value as 'all' | Region)}
                    options={[{ value: 'all', label: 'All regions' }, ...(Object.keys(REGIONS) as Region[]).map(value => ({ value, label: REGIONS[value] }))]}
                  />
                </Field>
              </div>
              <RadioGroup
                label="Period"
                orientation="horizontal"
                value={period}
                onValueChange={value => setPeriod(value as Period)}
                options={(Object.keys(PERIODS) as Period[]).map(value => ({ value, label: PERIODS[value].label }))}
              />
            </Row>
            <Stack gap={2}>
              <Switch label="Compare with last year" checked={compare} onCheckedChange={setCompare} />
              <Row gap={2}>
                <Filter size={14} aria-hidden="true" />
                <span className="ui-small ui-muted">{scope}</span>
                <Badge tone="warn">Example data</Badge>
              </Row>
            </Stack>
          </Row>
        </Card>

        <Kpis>
          <Kpi label="Revenue" value={k(view.total)} variant="accent" foot={scope} />
          <Kpi label="Average a month" value={k(view.average)} foot={`over ${PERIODS[period].months} months`} />
          <Kpi
            label="Growth in the period"
            value={percent(view.growth)}
            trend={view.growth >= 0 ? 'up' : 'down'}
            deltaTone={view.growth >= 0 ? 'good' : 'bad'}
            delta={view.growth >= 0 ? 'rising' : 'falling'}
            foot="first month to last"
          />
          <Kpi label="Against last year" value={percent(view.vsLastYear)} trend="up" deltaTone="good" delta="ahead" foot="same months" />
        </Kpis>

        <Card title="Revenue by month" description={compare ? 'This year against the same months last year.' : 'Revenue in $k each month.'}>
          <LineChart
            label={`Revenue by month, ${scope}`}
            data={view.trend}
            x="month"
            series={compare ? [{ key: 'revenue', label: 'This year' }, { key: 'lastYear', label: 'Last year' }] : [{ key: 'revenue', label: 'Revenue' }]}
            valueFormat={k}
            dots={view.trend.length <= 6}
            height={260}
          />
        </Card>

        <Grid cols={2}>
          <Card title="By product">
            <BarChart label={`Revenue by product, ${scope}`} data={view.products} x="product" series={[{ key: 'revenue', label: 'Revenue' }]} valueFormat={k} height={240} />
          </Card>
          <Card title="By channel">
            <PieChart label={`Revenue by channel, ${scope}`} data={view.channels} nameKey="channel" valueKey="revenue" valueFormat={k} donut height={240} />
          </Card>
        </Grid>

        <Card title="Top accounts" description={`${view.accounts.length} accounts in ${region === 'all' ? 'every region' : REGIONS[region]}.`}>
          <Table<Account>
            caption="Top accounts by revenue"
            captionHidden
            zebra
            rowKey={row => row.name}
            defaultSort={{ key: 'revenue', direction: 'descending' }}
            columns={[
              { key: 'name', header: 'Account', sortable: true, render: row => <strong>{row.name}</strong> },
              { key: 'region', header: 'Region', sortable: true, render: row => REGIONS[row.region] },
              { key: 'revenue', header: 'Revenue', align: 'right', sortable: true, render: row => k(row.revenue) },
              {
                key: 'growth',
                header: 'Growth',
                align: 'right',
                sortable: true,
                render: row => <Badge tone={row.growth >= 0 ? 'good' : 'bad'}>{percent(row.growth)}</Badge>,
              },
            ]}
            rows={view.accounts}
          />
        </Card>
      </Stack>
    </Section>
  )
}
