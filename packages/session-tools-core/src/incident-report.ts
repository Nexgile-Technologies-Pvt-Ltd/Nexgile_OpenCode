/**
 * AUT-6: what `report_incident` takes: what a thread found out about an alarm. A file of its own, because
 * `@nexgile/shared/threads/incident-report`, which checks it and keeps it, is read in browsers too.
 */
import { z } from 'zod/v3';

/** Where a cause lies: in the code, in a setting (also one that is not in a repository), in a system of somebody else, or nothing is broken. */
export const INCIDENT_CAUSE_KINDS = ['code', 'setting', 'outside', 'false_alarm'] as const;

const time = 'as ISO 8601 with its time zone, such as 2026-12-31T03:02:00Z';
const source = z.object({
  name: z.string().min(1).describe('Where you saw it, in two or three words that people know it by, such as "log of checkout" or "graph Redis connections"'),
  url: z.string().optional().describe('Its https address, exactly as the source gave it. Leave it out when you have none: never make one up'),
});
const fact = z.object({ text: z.string().min(1).describe('One short sentence with the number or the quoted line'), source });

/** The shape of the tool. Lengths are checked by `readIncidentReport`, which says by how much something is too long. */
export const ReportIncidentSchema = z.object({
  title: z.string().min(1).describe('What is broken since when, in at most ten words, such as "Checkout answers 500 since 3:02 UTC"'),
  since: z.string().optional().describe(`When it began, as the facts show it and not when the alarm came, ${time}. Leave it out when the facts do not show it`),
  cause_found: z.boolean().describe('true only when the facts show the cause. false means "I do not know": say so in the summary, and give what you have as guesses'),
  summary: z.string().min(1).describe('One or two sentences that somebody reads on a phone at night: the most likely cause and since when it is live, or that you do not know'),
  effect: z.string().optional().describe('One sentence: who notices it and how, as far as the facts show it'),
  causes: z.array(z.object({
    what: z.string().min(1).describe('The possible cause in one short sentence'),
    kind: z.enum(INCIDENT_CAUSE_KINDS).describe('"code"; "setting": a value, a flag or a limit that somebody set; "outside": a system of somebody else; "false_alarm": nothing is broken, the alarm is wrong'),
    change: source.extend({ at: z.string().optional().describe(`When it went live, ${time}`) }).optional().describe('The pull request, the deployment, the flag or the setting that brought it, when there is one'),
    speaks_for: z.array(fact).describe('What you saw that speaks for it'),
    speaks_against: z.array(fact).describe('What you saw that speaks against it. An empty list means that you looked and found nothing'),
  })).describe('At most three, the most likely one first. None when nothing points anywhere'),
  do_now: z.string().min(1).describe('What a person should do now, one step in a sentence. You do none of it yourself'),
  repair: z.string().optional().describe('Only when a change in the repository repairs the first cause: which change, in which file. Another agent writes it, with a test, when that is allowed'),
  not_looked_at: z.array(z.object({ what: z.string().min(1), why: z.string().min(1) })).optional().describe('What you could not look at and why, such as a source that did not answer. Never guess what it would have said'),
  times: z.array(fact.extend({ at: z.string().describe(`When it happened, ${time}`) })).optional().describe('The time line: changes that went live, the first error, limits that were reached. The app adds the alarms and your report itself'),
  afterwards: z.array(z.string().min(1)).optional().describe('For the report afterwards: what would keep it from coming again, one short sentence each'),
});
export type ReportIncidentToolInput = z.input<typeof ReportIncidentSchema>;
