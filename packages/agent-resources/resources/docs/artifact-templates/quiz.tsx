// @style bold
import { useState } from 'react'
import { ArrowRight, CircleCheck, CircleX, RotateCcw } from 'lucide-react'
import { Accordion, Badge, Button, Callout, Card, Kpi, Kpis, Progress, RadioGroup, Row, Section, Stack } from '@nexgile/ui'

interface Question {
  question: string
  choices: string[]
  /** The index of the right choice. */
  answer: number
  /** Why it is right: shown after the answer is checked. */
  why: string
}

const QUESTIONS: Question[] = [
  {
    question: 'Which layer of the atmosphere holds most of the ozone?',
    choices: ['Troposphere', 'Stratosphere', 'Mesosphere', 'Thermosphere'],
    answer: 1,
    why: 'About 90% of ozone sits in the stratosphere, 15 to 35 km up, where it absorbs most of the sun\'s ultraviolet light.',
  },
  {
    question: 'What share of the Earth\'s surface is covered by oceans?',
    choices: ['About 51%', 'About 61%', 'About 71%', 'About 81%'],
    answer: 2,
    why: 'Oceans cover about 71% of the surface and hold about 97% of the planet\'s water.',
  },
  {
    question: 'Which gas makes up most of the air we breathe?',
    choices: ['Oxygen', 'Nitrogen', 'Carbon dioxide', 'Argon'],
    answer: 1,
    why: 'Dry air is about 78% nitrogen and 21% oxygen; carbon dioxide is around 0.04%.',
  },
  {
    question: 'What drives the seasons?',
    choices: ['The distance to the sun', 'The tilt of the Earth\'s axis', 'The moon\'s orbit', 'Ocean currents'],
    answer: 1,
    why: 'The axis is tilted about 23.4°, so each hemisphere gets more direct sunlight for part of the year. The distance to the sun barely changes.',
  },
]

const verdict = (score: number, total: number) =>
  score === total ? 'Perfect: every answer right.' : score >= total * 0.75 ? 'Well done: nearly all of them.' : score >= total / 2 ? 'Good start: read the explanations below.' : 'Worth another go: the explanations below help.'

export default function App() {
  const [index, setIndex] = useState(0)
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const [checked, setChecked] = useState(false)
  const [answers, setAnswers] = useState<number[]>([])
  const finished = answers.length === QUESTIONS.length && !checked

  const current = QUESTIONS[index]!
  const right = checked && Number(picked) === current.answer
  const score = answers.filter((answer, at) => answer === QUESTIONS[at]!.answer).length

  const check = () => {
    setChecked(true)
    setAnswers(previous => [...previous, Number(picked)])
  }
  const next = () => {
    setChecked(false)
    setPicked(undefined)
    if (index < QUESTIONS.length - 1) setIndex(index + 1)
  }
  const restart = () => {
    setIndex(0)
    setPicked(undefined)
    setChecked(false)
    setAnswers([])
  }

  return (
    <Section width="narrow" eyebrow="Quiz" title="Our planet in four questions" description="Pick an answer, check it, and see why. Your score comes at the end.">
      <>
        {finished ? (
          <Stack gap={6}>
            <Kpis min={180}>
              <Kpi label="Your score" value={`${score} of ${QUESTIONS.length}`} variant="accent" />
              <Kpi label="Right" value={`${Math.round((score / QUESTIONS.length) * 100)}%`} />
            </Kpis>
            <p className="ui-lead">
              You got {score} of {QUESTIONS.length}. {verdict(score, QUESTIONS.length)}
            </p>
            <Accordion
              type="multiple"
              items={QUESTIONS.map((item, at) => ({
                value: String(at),
                title: (
                  <Row gap={3}>
                    {answers[at] === item.answer ? <CircleCheck size={18} aria-label="Right" /> : <CircleX size={18} aria-label="Wrong" />}
                    <span>{item.question}</span>
                  </Row>
                ),
                content: (
                  <Stack gap={2}>
                    <p>
                      Your answer: <strong>{item.choices[answers[at]!]}</strong>
                      {answers[at] === item.answer ? '' : `. The answer: ${item.choices[item.answer]}.`}
                    </p>
                    <p className="ui-muted">{item.why}</p>
                  </Stack>
                ),
              }))}
            />
            <Row>
              <Button variant="primary" icon={<RotateCcw size={18} aria-hidden="true" />} onClick={restart}>
                Try again
              </Button>
            </Row>
          </Stack>
        ) : (
          <Stack gap={5}>
            <Row justify="between">
              <Badge tone="accent">
                Question {index + 1} of {QUESTIONS.length}
              </Badge>
              <span className="ui-small ui-muted">{score} right so far</span>
            </Row>
            <Progress label="Questions answered" value={answers.length} max={QUESTIONS.length} valueText={`${answers.length} of ${QUESTIONS.length} answered`} />
            <Card variant="raised">
              <Stack gap={5}>
                <RadioGroup
                  key={index}
                  label={<span className="ui-h3">{current.question}</span>}
                  options={current.choices.map((choice, at) => ({ value: String(at), label: choice, disabled: checked }))}
                  value={picked}
                  onValueChange={setPicked}
                />
                {checked && (
                  <Callout tone={right ? 'good' : 'bad'} title={right ? 'Right' : `Not quite: it is ${current.choices[current.answer]}`} icon={right ? <CircleCheck size={18} aria-hidden="true" /> : <CircleX size={18} aria-hidden="true" />}>
                    {current.why}
                  </Callout>
                )}
                <Row justify="between">
                  <span className="ui-small ui-muted">{checked ? 'Read why, then go on.' : 'Pick one answer.'}</span>
                  {checked ? (
                    <Button variant="primary" icon={<ArrowRight size={18} aria-hidden="true" />} onClick={next}>
                      {index < QUESTIONS.length - 1 ? 'Next question' : 'See your score'}
                    </Button>
                  ) : (
                    <Button variant="primary" disabled={picked === undefined} onClick={check}>
                      Check answer
                    </Button>
                  )}
                </Row>
              </Stack>
            </Card>
          </Stack>
        )}
      </>
    </Section>
  )
}
