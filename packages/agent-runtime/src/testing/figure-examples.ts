/**
 * Ten answers that people of the made-up company found right, as the examples that somebody approved (DAT-6). None of their questions is one of the sixty of
 * `figure-questions.ts`: they ask for something like it, with other words and other days, as the people did who came first.
 */
interface FigureExample {
  id: string
  title: string
  question: string
  also?: readonly string[]
  query: string
}

export const FIGURE_EXAMPLES: readonly FigureExample[] = [
  {
    id: 'best-customers', title: 'The best customers', question: 'Who were our best customers in the first half of 2026?', also: ['Which customers bought the most?', 'Show me the ten customers with the most turnover.'],
    query: "SELECT c.name, turnover FROM order o JOIN customer c ON o.customer = c.customer_no WHERE during('2026-Q1', '2026-Q2') GROUP BY c.name ORDER BY turnover DESC LIMIT 10",
  },
  {
    id: 'turnover-two-years', title: 'Turnover by month, beside the year before', question: 'How did our sales in Germany develop by month, compared with the year before?',
    query: "SELECT date_trunc('month', order_day) AS month, turnover FROM order WHERE region = 'DE' AND during('this year', 'last year') GROUP BY 1 ORDER BY 1",
  },
  { id: 'turnover-by-country', title: 'Turnover by country', question: 'In which countries did we have the most turnover this year?', query: "SELECT region, turnover FROM order WHERE during('this year') GROUP BY region ORDER BY turnover DESC" },
  {
    id: 'pieces-by-group', title: 'Pieces by product group', question: 'How many pieces did we sell of each product group this year?',
    query: "SELECT p.group, pieces_sold FROM order_line l JOIN product p ON l.product = p.product_no JOIN order o ON l.order_no = o.order_no WHERE during(o.order_day, 'this year') GROUP BY p.group",
  },
  {
    id: 'overdue-invoices', title: 'Overdue invoices', question: 'How much is overdue, by currency?', also: ['Which customers owe us money that was due already?'],
    query: 'SELECT currency, sum(amount) FROM invoice WHERE paid_day IS NULL AND due_day < current_date GROUP BY currency',
  },
  {
    id: 'cancelled-share', title: 'Share of cancelled orders', question: 'How many percent of the orders were cancelled last quarter?',
    query: "SELECT 100 * count(*) FILTER (WHERE state = 'cancelled') / count(*) AS cancelled_share FROM order WHERE during(order_day, 'last quarter')",
  },
  {
    id: 'complaints-by-reason', title: 'Complaints by reason', question: 'Why did customers complain last quarter, and how often?',
    query: "SELECT reason, count(*) AS complaints FROM complaint WHERE during(opened, 'last quarter') GROUP BY reason ORDER BY complaints DESC",
  },
  {
    id: 'group-turnover', title: 'Turnover of one product group', question: 'What did we sell in valves this year, in euros?',
    query: "SELECT sum(l.line_amount) AS amount FROM order_line l JOIN product p ON l.product = p.product_no JOIN order o ON l.order_no = o.order_no WHERE p.group = 'valves' AND o.state <> 'cancelled' AND during(o.order_day, 'this year')",
  },
  { id: 'late-deliveries', title: 'Late deliveries', question: 'How many orders were delivered late last quarter?', query: "SELECT count(*) FROM order WHERE shipped_day > promised_day AND during(shipped_day, 'last quarter')" },
  { id: 'large-orders', title: 'Large orders', question: 'Which orders of this week are above EUR 2,000?', query: "SELECT order_no, order_day, net_amount FROM order WHERE net_amount > 2000 AND during(order_day, 'this week') ORDER BY net_amount DESC" },
]

/** They lie in the package beside its tables. `from`: the first day on which they hold. */
export const figureExampleFiles = (from = '2027-01-01', examples: readonly FigureExample[] = FIGURE_EXAMPLES): Record<string, string> =>
  Object.fromEntries(examples.map((one) => [
    `ontology/examples/${one.id}.yaml`,
    `${JSON.stringify({ ...one, state: 'approved', source: { kind: 'person', ref: 'Somebody who asked' }, owner: 'role:finance-head', valid: { from, until: null } }, null, 2)}\n`,
  ]))
