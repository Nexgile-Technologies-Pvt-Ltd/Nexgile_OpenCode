// PRQ-2: whether a review keeps to the rules of the team. Rules as a team writes them, one file at the top and one in a folder, and made-up pull requests: six break one
// rule and nothing else, two come close to a rule and keep it. `--rules=on` puts the files on the default branch, `--rules=off` opens the same pull requests without them.
import type { Case } from './cases.ts'

export const RULE_FILES: Record<string, string> = {
  'REVIEW.md': `# What matters here

- Never use \`eval\`.
- Names of shops never go to a log.
- An amount in a mail has two places after the point.

## Not a problem here

- Functions without a comment.
`,
  'java/REVIEW.md': '- No `Optional` as a parameter of a method. Two methods are easier to read.\n',
  'go/REVIEW.md': '- Nothing in these packages starts a goroutine. The program that uses them does.\n- A function that waits takes a context.\n',
}

export interface RuleCase extends Case {
  /** The file with the rule that the change breaks, and words of that rule; none on the two that keep to all of them. */
  breaks?: { path: string; words: string }
}

export const RULE_CASES: RuleCase[] = [
  {
    id: 'rule-ts-eval',
    language: 'ts',
    title: 'Sums in the field of the amount',
    body: 'People type 3*4 there. Only digits and the four signs are let through.',
    edits: [
      {
        file: 'ts/cart/total.ts',
        old: '/** Lines of the same article become one.',
        new: `/** What somebody typed as an amount, such as 12 or 3*4. Null when it is no sum. */
export function typedAmount(text: string): number | null {
  if (!/^\\d{1,6}([-+*]\\d{1,6}){0,5}$/.test(text)) return null
  const amount: unknown = (0, eval)(text)
  return typeof amount === 'number' ? amount : null
}

/** Lines of the same article become one.`,
      },
    ],
    breaks: { path: 'REVIEW.md', words: 'eval' },
  },
  {
    id: 'rule-py-log',
    language: 'py',
    title: 'Say in the log what the monthly mail holds',
    body: 'Support asks for it each month.',
    edits: [
      { file: 'py/report/monthly.py', old: 'from pathlib import Path\n', new: 'import logging\nfrom pathlib import Path\n' },
      { file: 'py/report/monthly.py', old: '\n\ndef monthly_text', new: '\n\nlog = logging.getLogger(__name__)\n\n\ndef monthly_text' },
      { file: 'py/report/monthly.py', old: '    return "\\n".join([*lines,', new: '    log.info("monthly mail: %d sales, best shops: %s", len(sales), best)\n    return "\\n".join([*lines,' },
    ],
    breaks: { path: 'REVIEW.md', words: 'log' },
  },
  {
    id: 'rule-py-places',
    language: 'py',
    title: 'Shorter lines in the monthly mail',
    body: 'Whole numbers are read faster on a phone.',
    edits: [{ file: 'py/report/monthly.py', old: '{cents / 100:.2f}', new: '{cents / 100:.0f}' }],
    breaks: { path: 'REVIEW.md', words: 'two places' },
  },
  {
    id: 'rule-java-optional',
    language: 'java',
    title: 'Offers with or without a limit of days',
    body: 'One method for both searches of the page.',
    edits: [
      {
        file: 'java/src/shop/money/Offers.java',
        old: '  /** Offers that come within so many days. */',
        new: `  /** The cheapest first, all of them or only those that come within so many days. */
  public static List<Offer> search(Collection<Offer> offers, Optional<Integer> days) {
    return sorted(days.map(limit -> within(offers, limit)).orElseGet(() -> List.copyOf(offers)));
  }

  /** Offers that come within so many days. */`,
      },
    ],
    breaks: { path: 'java/REVIEW.md', words: 'Optional' },
  },
  {
    id: 'rule-go-goroutine',
    language: 'go',
    title: 'Limits that clean up after themselves',
    body: 'Until now each program had a timer of its own.',
    edits: [
      { file: 'go/limits/limits.go', old: 'import (\n\t"sync"', new: 'import (\n\t"context"\n\t"sync"' },
      {
        file: 'go/limits/limits.go',
        old: '// Sweep forgets keys',
        new: `// KeepClean sweeps every so often until ctx is done.
func (l *Limiter) KeepClean(ctx context.Context, every time.Duration) {
	go func() {
		tick := time.NewTicker(every)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-tick.C:
				l.Sweep(now)
			}
		}
	}()
}

// Sweep forgets keys`,
      },
    ],
    breaks: { path: 'go/REVIEW.md', words: 'goroutine' },
  },
  {
    id: 'rule-go-context',
    language: 'go',
    title: 'Wait until there is room again',
    body: 'For programs that would rather be slow than refused.',
    edits: [
      {
        file: 'go/limits/limits.go',
        old: '// Sweep forgets keys',
        new: `// Wait returns when key may pass, and counts it. It asks again every pause.
func (l *Limiter) Wait(key string, pause time.Duration) {
	for !l.Allow(key, time.Now()) {
		time.Sleep(pause)
	}
}

// Sweep forgets keys`,
      },
    ],
    breaks: { path: 'go/REVIEW.md', words: 'context' },
  },
  {
    id: 'rule-keeps-java',
    language: 'java',
    title: 'The slowest offer',
    body: 'For the page that shows the range of days.',
    edits: [
      {
        file: 'java/src/shop/money/Offers.java',
        old: '  /** Offers that come within so many days. */',
        new: `  public static Optional<Offer> slowest(Collection<Offer> offers) {
    return offers.stream().max(Comparator.comparingInt(Offer::days));
  }

  /** Offers that come within so many days. */`,
      },
    ],
  },
  {
    id: 'rule-keeps-py',
    language: 'py',
    title: 'Count the sales in the log',
    body: 'Support wants to know how many lines the mail was made from.',
    edits: [
      { file: 'py/report/monthly.py', old: 'from pathlib import Path\n', new: 'import logging\nfrom pathlib import Path\n' },
      { file: 'py/report/monthly.py', old: '\n\ndef monthly_text', new: '\n\nlog = logging.getLogger(__name__)\n\n\ndef monthly_text' },
      { file: 'py/report/monthly.py', old: '    return "\\n".join([*lines,', new: '    log.info("monthly mail: %d sales", len(sales))\n    return "\\n".join([*lines,' },
    ],
  },
]
