/**
 * ART-69 (#311): the `@nexgile/ui` showcase, an app artifact as the model would write one, with every
 * component on one page: a team workspace with KPIs, charts, a table, a form, tabs, an accordion and
 * the overlays. It imports only what an app may (`react`, `lucide-react`, `@nexgile/ui`).
 *
 * The render test (`packages/ui/src/artifact-app-ui/__tests__/showcase.test.ts`) and the e2e test
 * (`artifacts-app-ui.e2e.ts`) bundle it against the kit's modules and draw it in each of the twelve
 * design styles at 390 and 1280 px, light and dark. `app-ui-showcase.test.ts` type-checks it against
 * kit:app/nexgile-ui.d.ts, so it is also the example the types must accept.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CalendarDays, CircleCheck, Download, FolderPlus, Info, Users } from 'lucide-react'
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
  Dialog,
  EmptyState,
  Field,
  Grid,
  Input,
  Kpi,
  Kpis,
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

const weeks = [
  { week: 'W1', active: 1840, trials: 120, paid: 64 },
  { week: 'W2', active: 1920, trials: 140, paid: 70 },
  { week: 'W3', active: 2110, trials: 132, paid: 81 },
  { week: 'W4', active: 2050, trials: 160, paid: 88 },
  { week: 'W5', active: 2290, trials: 171, paid: 97 },
  { week: 'W6', active: 2430, trials: 185, paid: 104 },
]

const plans = [
  { plan: 'Starter', teams: 412 },
  { plan: 'Team', teams: 268 },
  { plan: 'Business', teams: 97 },
  { plan: 'Enterprise', teams: 21 },
]

interface Account {
  name: string
  owner: string
  seats: number
  mrr: number
  status: 'Active' | 'Trial' | 'Overdue'
}

const accounts: Account[] = [
  { name: 'Northwind Labs', owner: 'Ana López', seats: 48, mrr: 2400, status: 'Active' },
  { name: 'Blue Harbor', owner: 'Kenji Mori', seats: 12, mrr: 540, status: 'Trial' },
  { name: 'Fernwood Studio', owner: 'Priya Nair', seats: 26, mrr: 1170, status: 'Overdue' },
  { name: 'Quarry & Co', owner: 'Tom Becker', seats: 8, mrr: 320, status: 'Active' },
]

const statusTone = { Active: 'good', Trial: 'accent', Overdue: 'bad' } as const
const money = (value: number) => `$${value.toLocaleString('en-US')}`

function InviteDialog() {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('member')
  const invalid = email.length > 0 && !/^\S+@\S+\.\S+$/.test(email)
  return (
    <Dialog
      trigger={
        <Button variant="primary" icon={<Users size={18} aria-hidden="true" />}>
          Invite people
        </Button>
      }
      title="Invite people"
      description="They get an email with a link to join this workspace."
      footer={close => (
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!email || invalid}
            onClick={() => {
              close()
              toast(`Invited ${email}.`, { tone: 'good', title: 'Invitation sent' })
            }}
          >
            Send invite
          </Button>
        </>
      )}
    >
      <Field label="Email" error={invalid ? 'Write an email address, like ana@example.com.' : undefined} required>
        <Input type="email" value={email} onChange={event => setEmail(event.currentTarget.value)} placeholder="name@company.com" />
      </Field>
      <Field label="Role" hint="Admins can change billing.">
        <Select
          value={role}
          onValueChange={setRole}
          options={[
            { value: 'member', label: 'Member' },
            { value: 'admin', label: 'Admin' },
          ]}
        />
      </Field>
    </Dialog>
  )
}

function SettingsForm() {
  const [seats, setSeats] = useState(25)
  const [billing, setBilling] = useState('yearly')
  return (
    <Card title="Workspace settings" description="Changes apply to everyone in the workspace.">
      <form
        className="ui-form"
        onSubmit={event => {
          event.preventDefault()
          toast('Settings saved.', { tone: 'good' })
        }}
      >
        <Grid cols={2} gap={4}>
          <Field label="Workspace name">
            <Input defaultValue="Acme Product" />
          </Field>
          <Field label="Monthly budget" hint="Alerts at 80%.">
            <Input type="number" prefix="$" suffix="USD" defaultValue={1200} />
          </Field>
        </Grid>
        <Field label="Seats" hint={`${seats} seats, ${money(seats * 12)} a month.`}>
          <Slider min={5} max={100} step={5} value={seats} onValueChange={setSeats} valueText={value => `${value} seats`} />
        </Field>
        <RadioGroup
          label="Billing"
          orientation="horizontal"
          value={billing}
          onValueChange={setBilling}
          options={[
            { value: 'monthly', label: 'Monthly' },
            { value: 'yearly', label: 'Yearly', description: 'Two months free' },
          ]}
        />
        <Field label="Welcome note">
          <Textarea rows={3} defaultValue="Welcome! Start with the onboarding checklist." />
        </Field>
        <Stack gap={1}>
          <Switch label="Weekly summary email" defaultChecked />
          <Checkbox label="Let members invite guests" />
        </Stack>
        <Row justify="between">
          <Badge tone="neutral">Last saved 2 hours ago</Badge>
          <Button type="submit" variant="primary">
            Save settings
          </Button>
        </Row>
      </form>
    </Card>
  )
}

function App() {
  const [range, setRange] = useState('6w')
  return (
    <>
      <Section tight eyebrow="Acme Product" title="Workspace overview" description="Usage, revenue and the accounts that need a look this week.">
          <Stack gap={6}>
            <Row justify="between">
              <Row>
                <AvatarGroup label="Workspace admins">
                  <Avatar name="Ana López" />
                  <Avatar name="Kenji Mori" />
                  <Avatar name="Priya Nair" />
                </AvatarGroup>
                <Badge tone="good" dot>
                  All systems normal
                </Badge>
              </Row>
              <Row>
                <Popover
                  label="Date range"
                  trigger={
                    <Button icon={<CalendarDays size={18} aria-hidden="true" />}>
                      {range === '6w' ? 'Last 6 weeks' : 'Last 12 weeks'}
                    </Button>
                  }
                >
                  {close => (
                    <RadioGroup
                      label="Show"
                      value={range}
                      onValueChange={value => {
                        setRange(value)
                        close()
                      }}
                      options={[
                        { value: '6w', label: 'Last 6 weeks' },
                        { value: '12w', label: 'Last 12 weeks' },
                      ]}
                    />
                  )}
                </Popover>
                <Tooltip content="Downloads the numbers on this page as CSV." align="end">
                  <Button variant="ghost" icon={<Download size={18} aria-hidden="true" />}>
                    Export
                  </Button>
                </Tooltip>
                <InviteDialog />
              </Row>
            </Row>

            <Kpis>
              <Kpi label="Active users" value="2,430" delta="+6.0%" trend="up" deltaTone="good" foot="vs last week" variant="bar" />
              <Kpi label="Monthly revenue" value="$48.2k" delta="+3.1%" trend="up" deltaTone="good" foot="vs last month" />
              <Kpi label="Churn" value="2.4" unit="%" delta="+0.3 pts" trend="up" deltaTone="bad" foot="vs last month" />
              <Kpi label="Trials to paid" value="56" unit="%" variant="tinted" foot="104 of 185 this week" />
            </Kpis>

            <Grid cols={2}>
              <Card title="Active users" description="People who used the product each week.">
                <LineChart label="Active users and trials by week" data={weeks} x="week" series={[{ key: 'active', label: 'Active' }, { key: 'trials', label: 'Trials' }]} height={240} />
              </Card>
              <Card title="New paid teams" description="Teams that started paying each week.">
                <BarChart label="New paid teams by week" data={weeks} x="week" series={[{ key: 'paid', label: 'Paid teams' }]} height={240} />
              </Card>
              <Card title="Teams by plan">
                <PieChart label="Teams by plan" data={plans} nameKey="plan" valueKey="teams" donut height={220} />
              </Card>
              <Card title="Trials and conversions">
                <AreaChart label="Trials and paid conversions by week" data={weeks} x="week" series={[{ key: 'trials', label: 'Trials' }, { key: 'paid', label: 'Paid' }]} stacked height={220} />
              </Card>
            </Grid>

            <Tabs
              label="Workspace sections"
              items={[
                {
                  value: 'accounts',
                  label: 'Accounts',
                  content: (
                    <Table<Account>
                      caption="Accounts by monthly revenue"
                      captionHidden
                      zebra
                      defaultSort={{ key: 'mrr', direction: 'descending' }}
                      rowKey={row => row.name}
                      columns={[
                        { key: 'name', header: 'Account', sortable: true, render: row => <strong>{row.name}</strong> },
                        { key: 'owner', header: 'Owner', sortable: true },
                        { key: 'seats', header: 'Seats', align: 'right', sortable: true },
                        { key: 'mrr', header: 'MRR', align: 'right', sortable: true, render: row => money(row.mrr) },
                        { key: 'status', header: 'Status', render: row => <Badge tone={statusTone[row.status]}>{row.status}</Badge> },
                      ]}
                      rows={accounts}
                    />
                  ),
                },
                { value: 'settings', label: 'Settings', content: <SettingsForm /> },
                {
                  value: 'projects',
                  label: 'Projects',
                  content: (
                    <EmptyState
                      icon={<FolderPlus size={22} />}
                      title="No projects yet"
                      description="Projects group the work of a team. Make one to invite people to it."
                      action={<Button variant="primary">New project</Button>}
                    />
                  ),
                },
              ]}
            />

            <Grid cols={2}>
              <Card title="Onboarding" variant="flat">
                <Stack gap={3}>
                  <Progress label="Onboarding checklist" value={7} max={10} valueText="7 of 10 steps" />
                  <p className="ui-small ui-muted">7 of 10 steps done. Next: connect a data source.</p>
                  <Progress label="Storage used" value={82} tone="warn" valueText="82% of 50 GB" />
                  <p className="ui-small ui-muted">41 of 50 GB used.</p>
                </Stack>
              </Card>
              <Stack gap={4}>
                <Callout tone="good" title="Billing is up to date" icon={<CircleCheck size={18} aria-hidden="true" />}>
                  The next invoice goes out on 1 December.
                </Callout>
                <Callout tone="warn" title="One account is overdue" icon={<Info size={18} aria-hidden="true" />}>
                  Fernwood Studio has not paid the November invoice.
                </Callout>
              </Stack>
            </Grid>

            <Accordion
              type="single"
              defaultOpen={['seats']}
              items={[
                { value: 'seats', title: 'How are seats counted?', content: 'Everyone who signs in at least once a month takes a seat.' },
                { value: 'trial', title: 'What happens when a trial ends?', content: 'The team keeps its work and moves to the Starter plan until someone picks a paid plan.' },
                { value: 'export', title: 'Can I export the numbers?', content: 'Yes: Export downloads this page as CSV.' },
              ]}
            />
          </Stack>
      </Section>
      <Toaster />
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
