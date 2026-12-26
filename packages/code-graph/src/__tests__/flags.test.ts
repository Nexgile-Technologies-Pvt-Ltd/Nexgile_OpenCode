/** Where the code reads feature flags (`../host/flags.cjs`, DBR-5), from graphs that the packed engine built of made-up systems. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { FlagReads } from '../index.ts'
import { FLAGS_SHOP, FLAGS_SHOP_NAMES } from './flags-shop.ts'
import { ask, build, hasNode } from './helpers.ts'

/** The same questions in other languages, and code that only looks like it. */
const OTHER: Record<string, string> = {
  'java/Features.java': `package shop;

public enum Features {
  NEW_PRICING("new-pricing"),
  LOYALTY("loyalty-points");

  private final String key;
  Features(String key) { this.key = key; }
  public String key() { return key; }
}
`,
  'java/Pricing.java': `package shop;

import shop.Features;

public class Pricing {
  private final FeatureFlags flags;

  public double total(double sum) {
    if (flags.isActive(Features.NEW_PRICING)) {
      return sum * 0.95;
    }
    return sum;
  }

  public boolean isActiveFor(String name) {
    return flags.isActive(name);
  }

  /* flags.isActive("in-a-comment") is no read */
  public String region(String country) {
    String flag = String.format("pricing-%s", country);
    return flags.isActive(flag) ? "regional" : "one price";
  }
}
`,
  'py/delivery.py': `from features import feature_enabled

EXPRESS = "express-delivery"


def days(country):
    """feature_enabled("in-a-docstring") is no read"""
    if feature_enabled(EXPRESS):
        return 1
    if feature_enabled(f"express-{country}-v2"):  # feature_enabled("late-comment")
        return 2
    if feature_enabled("slow-boats", country):
        return 30
    return 3
`,
  'rb/gifts.rb': `class Gifts
  def fee
    return 3 if Flipper.enabled?(:gift_wrap)
    return 2 if Flipper.enabled? :paper_bags, user
    0
  end
end
`,
  'web/Cart.jsx': `import { useFlags } from 'launchdarkly-react-client-sdk'

export function Cart({ sum }) {
  const { newPricing, summerSale: sale } = useFlags()
  return (
    <Feature flag="loyalty-points">
      <b className="gift-wrap-x">{newPricing ? sum * 0.95 : sum}{sale}</b>
    </Feature>
  )
}
`,
  'web/theme.js': `const get = (key) => localStorage.getItem(key)

export function themeOf(client, user) {
  // a value like others, and one flag that is asked for over several lines
  const color = get('color-of-the-theme')
  return client.stringVariation(
    'theme-of-the-year',
    user,
    'plain',
  ) + color
}
`,
  // a change of a flag, a line of a log and an event are no reads of it
  'web/admin.js': `export function retire(flags, name) {
  console.log('retired-flag')
  flags.set('retired-flag', false)
  flags.disable('retired-flag')
  flags.on('flag-was-changed', () => {})
  flags.set('made-here', true)
  return document.querySelector('nav-bar').contains('some-thing') && 'x'.includes('y-z')
}
`,
  'go/main.go': `package main

import "flag"

func main() {
	port := flag.String("port-number", "80", "where it listens")
	_ = port
}
`,
  'config/flags.yaml': 'new-pricing: true\nretired-flag: false\n',
}

/** Things have features here, which are no flags, and many classes have an `of`. */
const THINGS: Record<string, string> = {
  'java/Capability.java': `public final class Capability {
    private final Features features = new Features();

    static Object of(String name) {
        return features.get(name);
    }
}
`,
  'java/Unit.java': `public final class Unit {
    static Object of(String name) {
        return name;
    }
}
`,
  'java/Meter.java': `public final class Meter {
    Object unit() {
        return Unit.of("kilowatt");
    }

    Object schemes() {
        return List.of("tcp-ip", "ssl-3");
    }

    Object night() {
        return Capability.of("night-mode");
    }
}
`,
}

/** What a program was started with is no feature flag, and what answers all flags of a customer is asked for the customer. */
const ARGUMENTS: Record<string, string> = {
  'go/billing/config.go': `package billing

import "flag"

const caFlag = "ca_file"

func (c *Config) update() {
	if v, set := getFlagValue("remote_address"); set {
		c.Address = v
	}
	if v, set := getFlagValue(caFlag); set {
		c.CA = v
	}
	if v, set := getBoolFlagValue("insecure_mode"); set {
		c.Insecure = v
	}
}

// getFlagValue answers an argument of the program
func getFlagValue(name string) (string, bool) {
	found, isSet := "", false
	flag.Visit(func(f *flag.Flag) {
		if f.Name == name {
			found, isSet = f.Value.String(), true
		}
	})
	return found, isSet
}

func GetFlagValue(name string) string {
	v, _ := getFlagValue(name)
	return v
}

func getBoolFlagValue(name string) (bool, bool) {
	if v, isSet := getFlagValue(name); isSet {
		return v == "true", true
	}
	return false, false
}
`,
  'go/cli/main.go': `package cli

func Run(cmd *cobra.Command) {
	viper.BindPFlag("log_level", cmd.PersistentFlags().Lookup("log_level"))
	if cmd.Flags().Lookup("dry_run").Changed {
		return
	}
	billing.GetFlagValue("from_outside")
}
`,
  // options with the name of their part before them
  'go/tracker/tracker.go': `package tracker

func (c *Config) RegisterFlags(prefix string, f *flag.FlagSet) {
	f.BoolVar(&c.Enabled, prefix+"tracker.enable", false, "Turns the tracker on")
	f.BoolVar(&c.Sync, prefix+"."+"tracker.sync-now", false, "Reads all at the start")
	f.StringVar(&c.Store, "store.tracker."+c.name, "", "")
	f.StringVar(&c.Kind, prefix+"kind", "", "one word says nothing")
	// f.BoolVar(&c.Old, prefix+"tracker.old", false, "")
	f.StringVar(&c.Whole, "tracker.whole", "", "nothing is put before it")
}
`,
  // the same name in another package, which asks the flag tool
  'go/shop/flags.go': `package shop

func getFlagValue(name string) bool {
	return client.BoolVariation(name)
}

func Fee() int {
	if getFlagValue("free_delivery") {
		return 0
	}
	return 3
}
`,
  'rust/main.rs': `fn main() {
    let matches = cli().get_matches();
    if matches.get_flag("verbose-output") {
        println!("more");
    }
}
`,
  'web/page.ts': `import { getEnabledFeatures, isFeatureEnabled } from './features'

export async function page(request: Request) {
  const all = await getEnabledFeatures(request, 'acme-corporation')
  return isFeatureEnabled('night-mode') ? all : []
}
`,
}

/** A tool wrote the flags of this shop as members with a `Value`, and other code for its messages. */
const TOOLED: Record<string, string> = {
  'flags/flags_gen.go': `// Code generated by OpenFeature CLI. DO NOT EDIT.
package flags

var NewPricing = struct {
	Stringer fmt.Stringer
	Value    evaluationValue[bool]
}{
	Stringer: stringer("new-pricing"),
	Value: func(ctx context.Context, evalCtx openfeature.EvaluationContext) bool {
		return client.Boolean(ctx, "new-pricing", false, evalCtx)
	},
}

var GiftWrap = struct {
	Stringer fmt.Stringer
	Value    evaluationValue[bool]
}{
	Stringer: stringer("gift-wrap"),
	Value: func(ctx context.Context, evalCtx openfeature.EvaluationContext) bool {
		return client.Boolean(ctx, "gift-wrap", false, evalCtx)
	},
}

var BetaSearch = struct {
	Value evaluationValue[bool]
}{
	Value: func(ctx context.Context, evalCtx openfeature.EvaluationContext) bool {
		return client.Boolean(ctx, "beta-search", false, evalCtx)
	},
}
`,
  'main.go': `package main

func (s *shop) total(ctx context.Context) int {
	nobody := openfeature.EvaluationContext{}
	if flags.NewPricing.Value(ctx, nobody) {
		return 95
	}
	if flags.BetaSearch.Value(ctx, nobody) {
		return 90
	}
	return 100
}

func (s *shop) each(ctx context.Context) {
	for _, one := range names() {
		client.Boolean(ctx, one, false, everybody)
	}
}

func (s *shop) asked(ctx context.Context, name string) bool {
	return client.Boolean(ctx, name, false, everybody)
}

func (s *shop) search(ctx context.Context) bool {
	return s.asked(ctx, "wide-search")
}
`,
  'proto/shop_grpc.pb.go': `package proto

func (UnimplementedFlagServer) GetFlag(context.Context, *GetFlagRequest) (*GetFlagResponse, error) {
	return nil, nil
}
`,
  'web/shop.ts': `// Code generated by protoc-gen-ts_proto. DO NOT EDIT.
export const Flag = {
  fromJSON(object: any) {
    const request = readMessage(object)
    return service.getFlag(request)
  },
}
`,
  'web/cart.ts': `export function isFull(items) {
  const count = items.length
  return Boolean(count)
}
`,
}

describe.skipIf(!hasNode)('where the code reads feature flags', () => {
  let dir: string
  const reads = async (name: string, names: readonly string[], more: object = {}) => JSON.parse((await ask(join(dir, `${name}-store`), join(dir, name), [['flags', { names, ...more }]]))[0]!) as FlagReads
  const files = async (name: string) => JSON.parse((await ask(join(dir, `${name}-store`), join(dir, name), [['files', {}]]))[0]!) as string[]
  const placed = (answer: FlagReads) => Object.fromEntries(answer.flags.map(f => [f.name, f.at.map(p => `${p.name} ${p.file}:${p.line}${p.through ? ` by ${p.through}` : ''}`)]))

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-flags-')))
    for (const [name, system] of [['shop', FLAGS_SHOP], ['other', OTHER], ['things', THINGS], ['setup', SETUP], ['arguments', ARGUMENTS], ['tooled', TOOLED], ['expected', EXPECTED], ['matched', MATCHED], ['named', NAMED]] as const) {
      for (const [path, text] of Object.entries(system)) {
        mkdirSync(dirname(join(dir, name, path)), { recursive: true })
        writeFileSync(join(dir, name, path), text)
      }
      expect(build({ root: join(dir, name), store: join(dir, `${name}-store`) }).last.type).toBe('done')
    }
  }, 120_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('of the shop: by its name, by the constant that holds it, and by the wrapper function that answers it', async () => {
    const answer = await reads('shop', FLAGS_SHOP_NAMES)
    expect(placed(answer)).toEqual({
      'new-pricing': ['orderTotal src/pricing.ts:4 by newPricingOn'],
      'loyalty-points': ['pointsFor src/loyalty.ts:5 by LOYALTY_POINTS'],
      'express-delivery': ['deliveryDays src/delivery.ts:4'],
      'gift-wrap': ['giftWrapFee src/gifts.ts:4'],
      'summer-sale': [],
    })
    // the one that nothing reads: a constant still holds its name
    expect(answer.flags.filter(f => f.reads === 0)).toEqual([{ name: 'summer-sale', reads: 0, at: [], tests: 0, elsewhere: { name: 'flags.ts', file: 'src/flags.ts', line: 4 }, perhaps: 0 }])
    expect(answer.flags[0]).toMatchObject({ reads: 1, tests: 2 })
    // asked for in the same way, and not in the list; what stands in a comment is not asked for
    expect(answer.unknown).toEqual([{ name: 'beta-search', reads: 1, at: [{ name: 'searchFields', file: 'src/regions.ts', line: 9 }] }])
    expect(answer.unresolved).toEqual([{ name: 'hasRegionalPrices', file: 'src/regions.ts', line: 4, pattern: 'pricing-…' }])
    expect([answer.unknownTotal, answer.unresolvedTotal, answer.cut]).toEqual([1, 1, false])
    expect(answer.readers).toEqual(['isOn', 'flagClient.isEnabled'])
    // names and places, never what the code says
    expect(JSON.stringify(answer)).not.toMatch(/Math|0\.95|return/)
  }, 60_000)

  it('in Java, Python, Ruby and JSX', async () => {
    const answer = await reads('other', [...FLAGS_SHOP_NAMES, 'retired-flag'])
    expect(placed(answer)).toEqual({
      'new-pricing': ['total java/Pricing.java:9 by NEW_PRICING', 'Cart web/Cart.jsx:4'],
      'loyalty-points': ['Cart web/Cart.jsx:6'],
      'express-delivery': ['days py/delivery.py:8 by EXPRESS'],
      'gift-wrap': ['fee rb/gifts.rb:3'],
      'summer-sale': ['Cart web/Cart.jsx:4'],
      'retired-flag': [],
    })
    expect(answer.flags.at(-1)!.elsewhere).toEqual({ name: 'flags.yaml', file: 'config/flags.yaml', line: 2 })
    expect(answer.flags.at(-1)).toMatchObject({ reads: 0, tests: 0, perhaps: 0 })
    expect(answer.unknown.map(u => `${u.name} ${u.at[0]!.file}:${u.at[0]!.line}`).sort()).toEqual(['paper_bags rb/gifts.rb:4', 'slow-boats py/delivery.py:12', 'theme-of-the-year web/theme.js:6'])
    expect(answer.unresolved.map(u => `${u.file}:${u.line} ${u.pattern}`)).toEqual(['java/Pricing.java:22 pricing-…', 'py/delivery.py:10 express-…-v2'])
  }, 60_000)

  it('a member of the environment or the configuration that is called as the flag is', async () => {
    const answer = await reads('setup', ['TELEMETRY_ENABLED', 'NEW_SCREENS', 'LEGACY_RECORDS', 'beta-search', 'UNUSED_SWITCH', 'host'])
    expect(placed(answer)).toEqual({
      TELEMETRY_ENABLED: ['setup src/setup.ts:4', 'report src/telemetry.ts:4'],
      NEW_SCREENS: ['setup src/setup.ts:4', 'report src/telemetry.ts:5'],
      LEGACY_RECORDS: ['records src/telemetry.ts:8'],
      'beta-search': ['report src/telemetry.ts:5'],
      // declared, and asked for nowhere
      UNUSED_SWITCH: [],
      // one word is what many things are called
      host: [],
    })
    // rows of a dump and a file that a tool made smaller hold no reads: nothing was left out
    expect(answer.cut).toBe(false)
  }, 60_000)

  it('what is asked for everything, and the marks of a record, bring no flags that the list does not have', async () => {
    const answer = await reads('setup', ['TELEMETRY_ENABLED', 'NEW_SCREENS'])
    expect(answer).toMatchObject({ unknown: [], unknownTotal: 0, unresolved: [], unresolvedTotal: 0, readers: [] })
    // marks count once they are asked for a flag of the list
    expect((await reads('setup', ['potential-duplicate'])).flags[0]).toMatchObject({ reads: 1 })
  }, 60_000)

  it('a function that hands a name on is meant by its links, not every function that is called like it', async () => {
    const answer = await reads('things', ['new-pricing'])
    expect(answer.unknown).toEqual([{ name: 'night-mode', reads: 1, at: [{ name: 'night', file: 'java/Meter.java', line: 11 }] }])
    expect(answer.unknownTotal).toBe(1)
  }, 60_000)

  it('the arguments of a program, and whose flags a function lists, are no flags', async () => {
    const answer = await reads('arguments', ['new-pricing'])
    expect(answer.unknown.map(u => `${u.name} ${u.at[0]!.file}:${u.at[0]!.line}`).sort()).toEqual(['free_delivery go/shop/flags.go:8', 'night-mode web/page.ts:5'])
    expect(answer.unresolved).toEqual([])
  }, 60_000)

  it('a flag that is asked for its value is named, and what a tool wrote or a cast of JavaScript puts no name together', async () => {
    const answer = await reads('tooled', ['new-pricing', 'gift-wrap'])
    expect(placed(answer)['new-pricing']).toContain('total main.go:5')
    // one by its definition, one through a method that hands the name on
    expect(answer.unknown.map(u => u.name)).toEqual(['beta-search', 'wide-search'])
    // only the loop over names that stand somewhere else
    expect(answer.unresolved).toEqual([{ name: 'each', file: 'main.go', line: 16, pattern: null }])
  }, 60_000)

  it('a name put together from parts may be one of the list: it is said of the flag, and counted as no read', async () => {
    const answer = await reads('shop', ['pricing-de', 'pricing-fr', 'sale-de'])
    expect(answer.flags.map(f => [f.name, f.reads, f.perhaps])).toEqual([['pricing-de', 0, 1], ['pricing-fr', 0, 1], ['sale-de', 0, 0]])
  }, 60_000)

  it('two or more words of a name that are put together with something else may be it, wherever they stand', async () => {
    const answer = await reads('arguments', ['shop.tracker.enable', 'shop.tracker.sync-now', 'store.tracker.first', 'shop.kind', 'shop.tracker.old', 'shop.tracker.whole', 'shop.tracker.enable-all'])
    expect(answer.flags.map(f => [f.name, f.reads, f.perhaps])).toEqual([
      ['shop.tracker.enable', 0, 1], ['shop.tracker.sync-now', 0, 1], ['store.tracker.first', 0, 1],
      ['shop.kind', 0, 0], ['shop.tracker.old', 0, 0], ['shop.tracker.whole', 0, 0], ['shop.tracker.enable-all', 0, 0],
    ])
  }, 60_000)

  it('what only a test holds under a name is nothing that the code beside the test reads by that name', async () => {
    const answer = await reads('expected', ['archive-view', 'night-mode'])
    expect(placed(answer)).toEqual({
      // by the constant of the code itself; `permission.resource_key` is the column of a record, which a test's expected row fills
      'archive-view': ['pagesOf src/pages.ts:4 by archive'],
      // a constant that a test holds is still followed within the tests
      'night-mode': [],
    })
    expect(answer.flags.map(f => [f.name, f.reads, f.tests])).toEqual([['archive-view', 1, 0], ['night-mode', 0, 1]])
  }, 60_000)

  it('what a test hands the names to asks for no flags in the code', async () => {
    const answer = await reads('matched', ['new-pricing', 'late-orders'])
    expect(answer.flags.map(f => [f.name, f.reads, f.tests])).toEqual([['new-pricing', 1, 1], ['late-orders', 1, 1]])
    expect(answer.readers).toEqual(['config.isEnabled'])
    expect(answer.unknown.map(u => u.name)).toEqual(['split-orders'])
    expect(answer.unresolved).toEqual([])
  }, 60_000)

  it('the same method on an object of another name asks for flags too, and a method of that name of something else does not', async () => {
    const answer = await reads('named', ['stages.canary'])
    expect(answer.flags[0]).toMatchObject({ name: 'stages.canary', reads: 1 })
    expect(answer.readers).toEqual(['dynamicConfigService.isEnabled'])
    expect(answer.unknown).toEqual([{ name: 'pubsub', reads: 1, at: [{ name: 'start', file: 'java/Pubsub.java', line: 7 }] }])
    // a name that is put together there may be one of the list, and is said
    expect(answer.unresolved).toEqual([{ name: 'listens', file: 'java/Pubsub.java', line: 12, pattern: 'pubsub.…' }])
  }, 60_000)

  it('hidden files are not there, and what was not looked through is said', async () => {
    const hidden = [(await files('shop')).indexOf('src/loyalty.ts')]
    expect(placed(await reads('shop', ['loyalty-points'], { hidden }))).toEqual({ 'loyalty-points': [] })
    expect((await reads('shop', ['new-pricing'], { maxMs: -1 })).cut).toBe(true)
    const many = await reads('shop', Array.from({ length: 2_001 }, (_, i) => `flag-${i}`))
    expect([many.flags.length, many.cut]).toEqual([2_000, true])
    expect(await reads('shop', [])).toMatchObject({ flags: [], cut: false })
  }, 60_000)
})

/** A test that expects a row whose column holds the name of a flag, and code that compares that column of its records. */
/** The tests of Java hand the names to a matcher, `eq(…)`, and a query of the code compares its columns with a method of that name. */
const MATCHED: Record<string, string> = {
  'src/main/java/shop/Orders.java': `package shop;

public class Orders {
  private final DynamicConfigService config;

  public List<Order> open(String region) {
    boolean isNew = config.isEnabled("new-pricing", false);
    boolean isLate = config.isEnabled("late-orders", false);
    boolean isSplit = config.isEnabled("split-orders", false);
    return isNew || isLate || isSplit
        ? db.select().where(STATE.eq("open")).and(REGION.eq(region)).fetch()
        : db.select().where(STATE.eq("ready")).fetch();
  }
}
`,
  'src/test/java/shop/OrdersTest.java': `package shop;

public class OrdersTest {
  void asksForBoth() {
    when(config.isEnabled(eq("new-pricing"), anyBoolean())).thenReturn(true);
    when(config.isEnabled(eq("late-orders"), anyBoolean())).thenReturn(false);
  }
}
`,
}

/** One service that is asked for flags, held under two names, and a door that has an `isEnabled` of its own. */
const NAMED: Record<string, string> = {
  'java/DynamicConfigService.java': `package shop;

public interface DynamicConfigService {
  boolean isEnabled(String flagName, boolean defaultValue);
}
`,
  'java/Canary.java': `package shop;

public class Canary {
  private final DynamicConfigService dynamicConfigService;

  boolean isShown() {
    return dynamicConfigService.isEnabled("stages.canary", false);
  }
}
`,
  'java/Pubsub.java': `package shop;

public class Pubsub {
  private final DynamicConfigService dynamicConfig;

  void start() {
    if (dynamicConfig.isEnabled("pubsub", true)) {
      listen();
    }
  }
  boolean listens(String queue) {
    return dynamicConfig.isEnabled("pubsub." + queue, true);
  }
}
`,
  'java/Door.java': `package shop;

public class Door {
  boolean isEnabled(String side, boolean defaultValue) {
    return defaultValue;
  }
}
`,
  'java/House.java': `package shop;

public class House {
  private final Door door;

  boolean isOpen() {
    return door.isEnabled("front", true);
  }
}
`,
}

const EXPECTED: Record<string, string> = {
  'src/names.ts': `export const NAMES = { archive: 'archive-view' }
`,
  'src/pages.ts': `import { NAMES } from './names'

export function pagesOf(flags) {
  return flags.isEnabled(NAMES.archive) ? ['archive'] : []
}
`,
  'src/permissions.ts': `export const OWN_RESOURCE = 'pages/own'

export function isOwn(permission) {
  if (!permission) return false
  return permission.resource_key === OWN_RESOURCE
}
`,
  'src/__tests__/permissions.test.ts': `import { isOwn } from '../permissions'
import { flags } from '../flags'

const NIGHT = 'night-mode'

it('lists the rows of the feature', () => {
  expect(rows()).toEqual([{ uri: 'archive-view/open', resource_key: 'archive-view' }])
  expect(isOwn(rows()[0])).toBe(false)
  expect(flags.isEnabled(NIGHT)).toBe(false)
})
`,
}

/** Flags that the program's environment holds, one lookup for everything it is set up with, and records with marks that are called flags. */
const SETUP: Record<string, string> = {
  'src/telemetry.ts': `import { env } from './environment'

export function report() {
  if (!env.TELEMETRY_ENABLED) return null
  return process.env.NEW_SCREENS === 'yes' ? window.config.features.betaSearch : 1
}
export function records() {
  const { LEGACY_RECORDS, HOST } = config
  return LEGACY_RECORDS && HOST && env.host
}
`,
  'src/environment.ts': `export const env = cleanEnv(process.env, {
  TELEMETRY_ENABLED: bool({ default: false }),
  UNUSED_SWITCH: bool({ default: false }),
})
`,
  'src/setup.ts': `import { findValue } from './values'

export function setup() {
  const switches = [findValue('TELEMETRY_ENABLED'), findValue('NEW_SCREENS')]
  const secrets = [findValue('DOMAIN'), findValue('SSL_CRT'), findValue('DATABASE_USER'), findValue('DATABASE_PASSWORD')]
  const hosts = [findValue('MAIL_HOST'), findValue('LOGIN_URL'), findValue('GATEWAY_HOST')]
  return [switches, secrets, hosts]
}
export function defineIfMissing(name: string) {
  return findValue(name)
}
`,
  'src/actions.ts': `import { defineIfMissing } from './setup'

export function actionsOf(record) {
  defineIfMissing('BACKUP_HOST')
  if (record.flags.includes('potential-duplicate')) return []
  return record.flags.includes(record.wanted) ? ['edit'] : ['archive']
}
`,
  'data/dump.sql': `-- a dump\nCREATE TABLE names (name text);\n${`INSERT INTO names VALUES ('${'x'.repeat(100)}');\n`.repeat(9_000)}`,
  'public/reader.min.js': `const a = 1;\n${'function b(){return 2}\n'.repeat(50_000)}`,
}

describe('a name that is put together', () => {
  const { patternOf } = createRequire(import.meta.url)('../../host/flags.cjs') as { patternOf(expression: string): string | null }
  it.each([
    ["'pricing-' + country", 'pricing-…'],
    ["area + '-pricing'", '…-pricing'],
    ['"new-" + area + "-v" + 2', 'new-…-v…'],
    ['`pricing-${country}`', 'pricing-…'],
    ['`${area}`', '…'],
    ['f"pricing-{country}"', 'pricing-…'],
    ['"pricing-#{country}"', 'pricing-…'],
    ['"pricing-$country"', 'pricing-…'],
    ["'pricing-' . $country", 'pricing-…'],
    ['"pricing-" & country', 'pricing-…'],
    ["'pricing-' || country", 'pricing-…'],
    ['String.format("pricing-%s-%d", country, 2)', 'pricing-…-…'],
    ['"pricing-{}".format(country)', 'pricing-…'],
    ['"pricing-%s" % country', 'pricing-…'],
  ])('%s', (expression, pattern) => expect(patternOf(expression)).toBe(pattern))
  it.each(["'new-pricing'", '`new-pricing`', 'name', 'Features.NEW_PRICING', 'user.name', '{ key: 1 }', "'{braces}'"])('%s is none', (expression) => expect(patternOf(expression)).toBeNull())
})
