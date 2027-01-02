// @style botanical
import { useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CircleCheck, Send } from 'lucide-react'
import { Button, Callout, Card, Checkbox, EmptyState, Field, Grid, Input, RadioGroup, Row, Section, Select, Stack, Table, Textarea } from '@nexgile/ui'

interface Answers {
  name: string
  email: string
  company: string
  size: string
  service: string
  start: string
  budget: string
  goals: string
  updates: boolean
}

/** `1,000` is a thousand, and `2,50` is no number: a box of type "number" would make 250 of it. */
const amountOf = (text: string): number => Number(text.replace(/,(?=\d{3}\b)/g, ''))

const EMPTY: Answers = { name: '', email: '', company: '', size: '', service: 'workshop', start: '', budget: '', goals: '', updates: true }

const SIZES = [
  { value: '1-10', label: '1 to 10 people' },
  { value: '11-50', label: '11 to 50 people' },
  { value: '51-200', label: '51 to 200 people' },
  { value: '200+', label: 'More than 200' },
]
const SERVICES = [
  { value: 'workshop', label: 'A one-day workshop', description: 'For a team that is getting started.' },
  { value: 'programme', label: 'A six-week programme', description: 'Weekly sessions with homework.' },
  { value: 'advice', label: 'Ongoing advice', description: 'An hour a week, for as long as it helps.' },
]

type Errors = Partial<Record<keyof Answers, string>>

/** The steps: each names its fields and checks them before the next one opens. */
const STEPS: { title: string; check: (answers: Answers) => Errors }[] = [
  {
    title: 'You',
    check: answers => ({
      ...(answers.name.trim() ? {} : { name: 'Write your name.' }),
      ...(/^\S+@\S+\.\S+$/.test(answers.email.trim()) ? {} : { email: 'Write an email address, like ana@example.com.' }),
    }),
  },
  {
    title: 'Team',
    check: answers => ({
      ...(answers.company.trim() ? {} : { company: 'Write the name of your organisation.' }),
      ...(answers.size ? {} : { size: 'Pick the size of the team.' }),
    }),
  },
  {
    title: 'Service',
    check: answers => {
      const budget = amountOf(answers.budget)
      return {
        ...(answers.start ? {} : { start: 'Pick a date to start.' }),
        ...(answers.budget === '' || (Number.isFinite(budget) && budget >= 0) ? {} : { budget: 'Write a number, or leave it empty.' }),
      }
    },
  },
  { title: 'Review', check: () => ({}) },
]

const labelOf = (options: { value: string; label: string }[], value: string) => options.find(option => option.value === value)?.label ?? value

export default function App() {
  const [step, setStep] = useState(0)
  const [answers, setAnswers] = useState<Answers>(EMPTY)
  const [errors, setErrors] = useState<Errors>({})
  const [sent, setSent] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)

  const set = <K extends keyof Answers>(key: K, value: Answers[K]) => {
    setAnswers(current => ({ ...current, [key]: value }))
    if (errors[key]) setErrors(current => ({ ...current, [key]: undefined }))
  }
  const go = (to: number) => {
    setStep(to)
    setErrors({})
    // Focus the new step's heading, so a screen reader says where the person is
    requestAnimationFrame(() => heading.current?.focus())
  }
  const next = () => {
    const found = STEPS[step]!.check(answers)
    setErrors(found)
    if (Object.keys(found).length === 0) go(step + 1)
  }

  const review = [
    { question: 'Name', answer: answers.name },
    { question: 'Email', answer: answers.email },
    { question: 'Organisation', answer: answers.company },
    { question: 'Team size', answer: labelOf(SIZES, answers.size) },
    { question: 'Service', answer: labelOf(SERVICES, answers.service) },
    { question: 'Start', answer: answers.start },
    { question: 'Budget', answer: answers.budget ? `$${amountOf(answers.budget).toLocaleString('en-US')}` : 'Not given' },
    { question: 'Goals', answer: answers.goals.trim() || 'Not given' },
    { question: 'Updates by email', answer: answers.updates ? 'Yes' : 'No' },
  ]
  const answersTable = (
    <Table
      caption="Your answers"
      captionHidden
      compact
      rowKey={row => row.question}
      columns={[
        { key: 'question', header: 'Question', render: row => <strong>{row.question}</strong> },
        { key: 'answer', header: 'Your answer' },
      ]}
      rows={review}
    />
  )

  if (sent) {
    return (
      <Section width="narrow" eyebrow="Request" title="Thank you">
        <Stack gap={5}>
          <Card>
            <EmptyState
              icon={<CircleCheck size={22} aria-hidden="true" />}
              title="Request ready"
              description={`${answers.name.trim()}, your request for ${labelOf(SERVICES, answers.service).toLowerCase()} is complete. This page sends nothing by itself: share it with the team that runs the training.`}
              action={
                <Button
                  onClick={() => {
                    setAnswers(EMPTY)
                    setSent(false)
                    go(0)
                  }}
                >
                  Start a new request
                </Button>
              }
            />
          </Card>
          <Card title="Your answers">{answersTable}</Card>
        </Stack>
      </Section>
    )
  }

  return (
    <Section width="narrow" eyebrow="Request" title="Book a training for your team" description="Four short steps, each checked before the next.">
      <Stack gap={6}>
        <ol className="ui-steps ui-steps--progress" aria-label="Steps">
          {STEPS.map((item, at) => (
            <li key={item.title} data-state={at < step ? 'done' : undefined} aria-current={at === step ? 'step' : undefined}>
              {item.title}
            </li>
          ))}
        </ol>

        <Card>
          <form
            className="ui-form"
            noValidate
            onSubmit={event => {
              event.preventDefault()
              if (step < STEPS.length - 1) next()
              else setSent(true)
            }}
          >
            <h2 className="ui-h3" ref={heading} tabIndex={-1} style={{ margin: 0 }}>
              Step {step + 1} of {STEPS.length}: {STEPS[step]!.title}
            </h2>

            {Object.values(errors).some(Boolean) && (
              <Callout tone="bad" title="Check the fields marked below">
                Each says what it needs.
              </Callout>
            )}

            {step === 0 && (
              <>
                <Field label="Your name" error={errors.name} required>
                  <Input autoComplete="name" value={answers.name} onChange={event => set('name', event.currentTarget.value)} />
                </Field>
                <Field label="Work email" hint="We write only about this request." error={errors.email} required>
                  <Input type="email" autoComplete="email" value={answers.email} onChange={event => set('email', event.currentTarget.value)} />
                </Field>
              </>
            )}

            {step === 1 && (
              <Grid cols={2} gap={4}>
                <Field label="Organisation" error={errors.company} required>
                  <Input autoComplete="organization" value={answers.company} onChange={event => set('company', event.currentTarget.value)} />
                </Field>
                <Field label="Team size" error={errors.size} required>
                  <Select placeholder="Pick one" options={SIZES} value={answers.size} onValueChange={value => set('size', value)} />
                </Field>
              </Grid>
            )}

            {step === 2 && (
              <>
                <RadioGroup label="What would help most?" options={SERVICES} value={answers.service} onValueChange={value => set('service', value)} />
                <Grid cols={2} gap={4}>
                  <Field label="Start" error={errors.start} required>
                    <Input type="date" value={answers.start} onChange={event => set('start', event.currentTarget.value)} />
                  </Field>
                  <Field label="Budget" hint="Optional." error={errors.budget}>
                    <Input className="ui-num" inputMode="decimal" prefix="$" value={answers.budget} onChange={event => set('budget', event.currentTarget.value)} />
                  </Field>
                </Grid>
                <Field label="What should the team be able to do afterwards?" hint="Optional.">
                  <Textarea rows={3} value={answers.goals} onChange={event => set('goals', event.currentTarget.value)} />
                </Field>
                <Checkbox label="Send me updates about this request by email" checked={answers.updates} onCheckedChange={value => set('updates', value)} />
              </>
            )}

            {step === 3 && answersTable}

            <Row justify="between">
              {step > 0 ? (
                <Button icon={<ArrowLeft size={18} aria-hidden="true" />} onClick={() => go(step - 1)}>
                  Back
                </Button>
              ) : (
                <span />
              )}
              {step < STEPS.length - 1 ? (
                <Button type="submit" variant="primary" icon={<ArrowRight size={18} aria-hidden="true" />}>
                  Continue
                </Button>
              ) : (
                <Button type="submit" variant="primary" icon={<Send size={18} aria-hidden="true" />}>
                  Send request
                </Button>
              )}
            </Row>
          </form>
        </Card>
      </Stack>
    </Section>
  )
}
