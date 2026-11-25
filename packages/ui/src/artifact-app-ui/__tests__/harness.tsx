/**
 * ART-69 (#311): one app with a scenario per component of `@nexgile/ui`, bundled against the kit's
 * built modules only (as an app artifact is) by `components.test.ts`. `window.__mount(name)` draws one
 * scenario; what the components report (a value picked, a dialog closed) goes to `window.__log`.
 */
import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Accordion,
  AreaChart,
  Avatar,
  AvatarGroup,
  Badge,
  BarChart,
  Button,
  Callout,
  Card,
  Checkbox,
  Container,
  Dialog,
  EmptyState,
  Field,
  Grid,
  Input,
  Kpi,
  Kpis,
  Label,
  LineChart,
  PieChart,
  Popover,
  Progress,
  RadioGroup,
  Row,
  Section,
  Select,
  Slider,
  Stack,
  Switch,
  Table,
  Tabs,
  Textarea,
  Toaster,
  Tooltip,
  toast,
} from '@nexgile/ui'

declare global {
  interface Window {
    __log: unknown[][]
    __mount: (name: string) => void
    __toast: typeof toast
  }
}

const log = (...entry: unknown[]) => window.__log.push(entry)

const months = [
  { month: 'Jan', visits: 120, signups: 30 },
  { month: 'Feb', visits: 180, signups: 42 },
  { month: 'Mar', visits: 150, signups: 38 },
  { month: 'Apr', visits: 240, signups: 61 },
]

function FieldScenario() {
  const [email, setEmail] = useState('')
  const error = email && !email.includes('@') ? 'Write an email address, like ana@example.com.' : undefined
  return (
    <Stack>
      <Field label="Email" hint="We only use it to send the receipt." error={error} required>
        <Input type="email" value={email} onChange={event => setEmail(event.currentTarget.value)} />
      </Field>
      <Field label="Budget" hint="A month.">
        <Input id="budget" type="number" prefix="$" suffix="USD" defaultValue={1200} />
      </Field>
      <Label htmlFor="free" required>
        Free text
      </Label>
      <input id="free" />
    </Stack>
  )
}

function ControlledDialog() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button id="before">Before</Button>
      <Dialog
        open={open}
        onOpenChange={next => {
          log('dialog', next)
          setOpen(next)
        }}
        trigger={<Button id="open-dialog">Edit plan</Button>}
        title="Edit the plan"
        description="Change the seats and the billing period."
        footer={close => (
          <>
            <Button id="cancel" onClick={close}>
              Cancel
            </Button>
            <Button
              id="save"
              variant="primary"
              onClick={() => {
                log('saved')
                close()
              }}
            >
              Save
            </Button>
          </>
        )}
      >
        <Field label="Seats">
          <Input id="seats" type="number" defaultValue={5} />
        </Field>
      </Dialog>
    </>
  )
}

const scenarios: Record<string, () => ReactNode> = {
  Container: () => (
    <>
      <Container id="plain">Plain</Container>
      <Container id="narrow" size="narrow">
        Narrow
      </Container>
    </>
  ),
  Section: () => (
    <Section id="section" tone="alt" tight eyebrow="Pricing" title="Plans for every team" description="Pick one; change it any time.">
      <p>Body</p>
    </Section>
  ),
  SectionActions: () => (
    <>
      <Section id="beside" title="Habits" actions={<Button>Add habit</Button>}>
        <p>Body</p>
      </Section>
      <Section id="centred" center title="Plans" actions={<Badge tone="good">New</Badge>}>
        <p>Body</p>
      </Section>
      <Section id="alone" actions={<Button>Only actions</Button>}>
        <p>Body</p>
      </Section>
      <Section id="none" title="No actions" actions={false}>
        <p>Body</p>
      </Section>
    </>
  ),
  Grid: () => (
    <>
      <Grid id="fixed" cols={4} gap={3}>
        <div>1</div>
        <div>2</div>
      </Grid>
      <Grid id="auto" min={180}>
        <div>1</div>
      </Grid>
    </>
  ),
  Stack: () => (
    <Stack id="stack" gap={6}>
      <div>1</div>
    </Stack>
  ),
  Row: () => (
    <Row id="row" justify="between" gap="20px">
      <div>1</div>
      <div>2</div>
    </Row>
  ),
  Card: () => (
    <Card id="card" variant="raised" title="Revenue" description="Last 30 days" actions={<Badge tone="good">Live</Badge>} as="section">
      <p>Body</p>
    </Card>
  ),
  Kpi: () => (
    <Kpis id="kpis" min={200}>
      <Kpi id="kpi" label="Active users" value="12,480" unit="users" delta="+8.2%" trend="up" deltaTone="good" foot="vs last month" variant="bar" />
      <Kpi label="Churn" value="2.1" unit="%" />
    </Kpis>
  ),
  Badge: () => (
    <Row>
      <Badge id="good" tone="good" dot>
        Paid
      </Badge>
      <Badge id="plain">New</Badge>
      <Badge id="outline" tone="bad" outline>
        Overdue
      </Badge>
    </Row>
  ),
  Callout: () => (
    <Callout id="callout" tone="warn" title="Check the dates">
      Two invoices share a number.
    </Callout>
  ),
  Table: () => (
    <Table
      id="table"
      caption="Invoices"
      zebra
      compact
      onSortChange={sort => log('sort', sort?.key, sort?.direction)}
      columns={[
        { key: 'name', header: 'Customer', sortable: true },
        { key: 'amount', header: 'Amount', align: 'right', sortable: true, render: row => `$${(row as { amount: number }).amount}` },
        { key: 'status', header: 'Status', render: row => <Badge tone={(row as { status: string }).status === 'Paid' ? 'good' : 'warn'}>{(row as { status: string }).status}</Badge> },
      ]}
      rows={[
        { name: 'Northwind', amount: 1200, status: 'Paid' },
        { name: 'Acme', amount: 90, status: 'Due' },
        { name: 'Globex', amount: 310, status: 'Paid' },
      ]}
      rowKey={row => (row as { name: string }).name}
    />
  ),
  TableEmpty: () => <Table id="table" columns={[{ key: 'name', header: 'Name' }]} rows={[]} empty="No invoices yet." />,
  Tabs: () => (
    <Tabs
      id="tabs"
      label="Report views"
      onValueChange={value => log('tab', value)}
      items={[
        { value: 'summary', label: 'Summary', content: <p>Summary panel</p> },
        { value: 'details', label: 'Details', content: <p>Details panel</p> },
        { value: 'off', label: 'Archived', content: <p>Off</p>, disabled: true },
        { value: 'notes', label: 'Notes', content: <p>Notes panel</p> },
      ]}
    />
  ),
  Accordion: () => (
    <Accordion
      id="accordion"
      type="single"
      defaultOpen={['a']}
      items={[
        { value: 'a', title: 'What is included?', content: 'Everything in the plan.' },
        { value: 'b', title: 'Can I cancel?', content: 'Any time, from Settings.' },
      ]}
    />
  ),
  Progress: () => (
    <Stack>
      <Progress id="progress" label="Storage used" value={42} max={60} tone="warn" valueText="42 of 60 GB" />
      <Progress id="over" label="Over" value={140} />
    </Stack>
  ),
  Avatar: () => (
    <AvatarGroup id="group" label="Assigned to">
      <Avatar id="ana" name="Ana María López" />
      <Avatar name="Ben" size={48} />
    </AvatarGroup>
  ),
  EmptyState: () => <EmptyState id="empty" title="No projects yet" description="Projects you make show here." action={<Button variant="primary">New project</Button>} />,
  Button: () => (
    <Row>
      <Button id="primary" variant="primary" onClick={() => log('click', 'primary')}>
        Save
      </Button>
      <Button id="busy" loading onClick={() => log('click', 'busy')}>
        Saving
      </Button>
      <Button id="small" variant="ghost" size="sm" aria-label="More">
        …
      </Button>
      <form
        onSubmit={event => {
          event.preventDefault()
          log('submit')
        }}
      >
        <Button id="in-form">Not a submit</Button>
      </form>
    </Row>
  ),
  Input: FieldScenario,
  Field: FieldScenario,
  Label: FieldScenario,
  Textarea: () => (
    <Field label="Notes" error="Too short.">
      <Textarea id="notes" rows={3} onChange={event => log('notes', event.currentTarget.value)} />
    </Field>
  ),
  Select: () => (
    <Field label="Plan">
      <Select
        id="plan"
        defaultValue="team"
        onValueChange={value => log('plan', value)}
        options={[
          { value: 'starter', label: 'Starter' },
          { value: 'team', label: 'Team' },
          { value: 'business', label: 'Business' },
        ]}
      />
    </Field>
  ),
  Checkbox: () => (
    <Stack>
      <Checkbox id="terms" label="I agree to the terms" onCheckedChange={checked => log('terms', checked)} />
      <Checkbox id="some" label="Some selected" indeterminate />
    </Stack>
  ),
  Switch: () => <Switch id="yearly" label="Billed yearly" defaultChecked onCheckedChange={checked => log('yearly', checked)} />,
  Slider: () => (
    <Field label="Seats">
      <Slider id="seats" min={1} max={50} defaultValue={10} valueText={value => `${value} seats`} onValueChange={value => log('seats', value)} />
    </Field>
  ),
  RadioGroup: () => (
    <RadioGroup
      label="Billing"
      hint="You can change it later."
      defaultValue="monthly"
      onValueChange={value => log('billing', value)}
      options={[
        { value: 'monthly', label: 'Monthly' },
        { value: 'yearly', label: 'Yearly', description: 'Two months free' },
        { value: 'never', label: 'Never', disabled: true },
      ]}
    />
  ),
  Dialog: ControlledDialog,
  Popover: () => (
    <Row>
      <Popover label="Filters" trigger={<Button id="filters">Filters</Button>} onOpenChange={open => log('popover', open)}>
        {close => (
          <Stack gap={2}>
            <Checkbox id="only-open" label="Only open" />
            <Button id="apply" variant="primary" onClick={close}>
              Apply
            </Button>
          </Stack>
        )}
      </Popover>
      <Button id="elsewhere">Elsewhere</Button>
    </Row>
  ),
  Tooltip: () => (
    <Tooltip content="Copies the link to this report.">
      <Button id="copy">Copy link</Button>
    </Tooltip>
  ),
  Toast: () => (
    <>
      <Toaster />
      <Button id="notify" onClick={() => toast('Saved the plan.', { tone: 'good', title: 'Saved', duration: 400 })}>
        Save
      </Button>
      <Button id="fail" onClick={() => toast('Could not reach the server.', { tone: 'bad' })}>
        Fail
      </Button>
    </>
  ),
  ToastAlone: () => (
    <Button id="notify" onClick={() => toast('Added to the list.')}>
      Add
    </Button>
  ),
  LineChart: () => <LineChart label="Visits and sign-ups" data={months} x="month" series={['visits', { key: 'signups', label: 'Sign-ups' }]} valueFormat={value => `${value}`} />,
  BarChart: () => <BarChart label="Visits by month" data={months} x="month" series={[{ key: 'visits', label: 'Visits' }]} caption="Source: analytics" />,
  AreaChart: () => <AreaChart label="Stacked" data={months} x="month" series={['visits', 'signups']} stacked />,
  PieChart: () => (
    <PieChart
      label="Plans"
      donut
      data={[
        { plan: 'Starter', count: 40 },
        { plan: 'Team', count: 35 },
        { plan: 'Business', count: 25 },
      ]}
      nameKey="plan"
      valueKey="count"
    />
  ),
}

window.__log = []
window.__toast = toast
const root = createRoot(document.getElementById('root')!)
window.__mount = name => {
  const Scenario = scenarios[name]
  if (!Scenario) throw new Error(`no scenario ${name}`)
  window.__log = []
  root.render(
    <main className="ui-container" style={{ paddingBlock: 24 }}>
      <Scenario />
    </main>,
  )
}
