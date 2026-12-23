import { describe, expect, test } from 'bun:test'
import { switchedOff, testCodeState } from '../test-code.ts'

/** Where a line of the text is that holds the words, from 1. */
const lineOf = (text: string, words: string): number => text.split('\n').findIndex(l => l.includes(words)) + 1
/** The line that switches off the test with `words`, or null. */
const offAt = (path: string, text: string, words: string): number | null => {
  const at = lineOf(text, words)
  expect(at).toBeGreaterThan(0)
  return switchedOff(path, text.split('\n'), at, at)?.line ?? null
}

/** One file of each test tool: a test that runs (`500`), and one that is switched off (`900`). */
const FILES: Array<[tool: string, path: string, text: string, off: string]> = [
  ['Jest, Vitest, Mocha', 'src/refund.test.ts', `describe('refund', () => {
  it('needs a second person', () => {
    expect(limit()).toBe(500)
  })

  it.skip('has a cap', async () => {
    const order = await make()

    expect(order.cap).toBe(900)
  })
})`, 'it.skip('],
  ['Jasmine', 'spec/refund.spec.js', `xdescribe('old rules', function () {
  it('has a cap', function () {
    expect(cap()).toBe(900)
  })
})
describe('refund', function () {
  it('needs a second person', function () {
    expect(limit()).toBe(500)
  })
})`, 'xdescribe('],
  ['Playwright', 'e2e/refund.e2e.ts', `test('needs a second person', async ({ page }) => {
  await expect(page.getByText('500')).toBeVisible()
})
test('has a cap', async ({ page }) => {
  test.skip()
  await expect(page.getByText('900')).toBeVisible()
})`, 'test.skip()'],
  ['JUnit 5', 'src/test/java/RefundTest.java', `class RefundTest {
    @Test
    void needsASecondPerson() {
        assertEquals(500, limit());
    }

    @Test
    @Disabled("since the new bank")
    @DisplayName("has a cap")
    void hasACap()
    {
        assertEquals(900, cap());
    }
}`, '@Disabled'],
  ['JUnit 4, the whole class', 'src/test/java/CapTest.java', `@Ignore
public class CapTest {
    @Test
    public void hasACap() {
        assertEquals(900, cap());
    }
}
class RefundTest {
    @Test public void limit() { assertEquals(500, limit()); }
}`, '@Ignore'],
  ['TestNG', 'src/test/java/RefundTestNg.java', `public class RefundTestNg {
  @Test(enabled = false, groups = {"old"})
  public void hasACap() {
    assertEquals(cap(), 900);
  }
  @Test(groups = {"new"})
  public void limit() {
    assertEquals(limit(), 500);
  }
}`, 'enabled = false'],
  ['NUnit', 'Refund.Tests/RefundTests.cs', `public class RefundTests
{
    [Test, Ignore("since the new bank")]
    public void HasACap()
    {
        Assert.That(Cap(), Is.EqualTo(900));
    }

    [Test]
    public void NeedsASecondPerson()
    {
        Assert.That(Limit(), Is.EqualTo(500));
    }
}`, 'Ignore('],
  ['xUnit', 'Refund.Tests/RefundFacts.cs', `public class RefundFacts
{
    [Theory(Skip = "slow")]
    [InlineData(1)]
    public void HasACap(int n)
    {
        Assert.Equal(900, Cap(n));
    }

    [Fact]
    public void NeedsASecondPerson() => Assert.Equal(500, Limit());
}`, 'Skip ='],
  ['pytest', 'tests/test_refund.py', `import pytest

def test_needs_a_second_person():
    assert limit() == 500

@pytest.mark.skip(reason="since the new bank")
@pytest.mark.parametrize("n", [1, 2])
def test_has_a_cap(n):
    order = make(n)

    assert order.cap == 900
`, '@pytest.mark.skip'],
  ['unittest', 'tests/test_caps.py', `class CapTest(TestCase):
    def test_limit(self):
        self.assertEqual(limit(), 500)

    def test_cap(self):
        self.skipTest("since the new bank")
        self.assertEqual(cap(), 900)
`, 'self.skipTest'],
  ['Go', 'pay/refund_test.go', `func TestLimit(t *testing.T) {
	if Limit() != 500 {
		t.Fatal("limit")
	}
}

func TestCap(t *testing.T) {
	t.Skip("since the new bank")
	if Cap() != 900 {
		t.Fatal("cap")
	}
}`, 't.Skip('],
  ['RSpec', 'spec/refund_spec.rb', `describe Refund do
  it "needs a second person" do
    expect(limit).to eq 500
  end

  it "has a cap", skip: "since the new bank" do
    expect(cap).to eq 900
  end
end`, 'skip:'],
  ['PHPUnit', 'tests/RefundTest.php', `class RefundTest extends TestCase
{
    public function testLimit(): void
    {
        $this->assertSame(500, limit());
    }

    public function testCap(): void
    {
        $this->markTestSkipped('since the new bank');
        $this->assertSame(900, cap());
    }
}`, 'markTestSkipped'],
  ['Rust', 'tests/refund.rs', `#[test]
fn limit() {
    assert_eq!(limit(), 500);
}

#[test]
#[ignore = "since the new bank"]
fn cap() {
    assert_eq!(cap(), 900);
}`, '#[ignore'],
  ['Swift', 'Tests/RefundTests.swift', `struct RefundTests {
    @Test func limit() { #expect(limit() == 500) }

    @Test(.disabled("since the new bank"))
    func cap() {
        #expect(cap() == 900)
    }
}`, '.disabled('],
  ['Googletest', 'tests/refund_test.cc', `TEST(Refund, Limit) {
  EXPECT_EQ(Limit(), 500);
}
TEST(Refund, DISABLED_Cap) {
  EXPECT_EQ(Cap(), 900);
}`, 'DISABLED_'],
  ['Cucumber', 'features/refund.feature', `Feature: Refunds
  Scenario: a second person
    Then the limit is 500

  @slow @skip
  Scenario: a cap
    Given an order
    Then the cap is 900
`, '@skip'],
]

describe('a test that is switched off (DBR-7)', () => {
  test.each(FILES)('%s', (_, path, text, off) => {
    expect(offAt(path, text, '900')).toBe(lineOf(text, off))
    expect(offAt(path, text, '500')).toBeNull()
    const at = lineOf(text, '900')
    expect(testCodeState(path, text.split('\n'), at, at)).toBe('off')
    expect(testCodeState(path, text.split('\n'), 1, 1)).not.toBeNull()
  })

  test('the whole file, for pytest and for Go', () => {
    expect(offAt('tests/test_cap.py', 'import pytest\n\npytestmark = pytest.mark.skip\n\ndef test_cap():\n    assert cap() == 900\n', '900')).toBe(3)
    expect(offAt('pay/cap_test.go', '//go:build ignore\n\npackage pay\n\nfunc TestCap(t *testing.T) {\n\tcheck(t, 900)\n}\n', '900')).toBe(1)
  })

  test('a test that is a comment', () => {
    const text = "describe('refund', () => {\n  // it('has a cap', () => {\n  //   expect(cap()).toBe(900)\n  // })\n  it('limit', () => {\n    // the bank says so\n    expect(limit()).toBe(500)\n  })\n})"
    expect(offAt('src/refund.test.ts', text, '900')).toBe(3)
    // a comment beside a line that runs is one, and no more
    expect(switchedOff('src/refund.test.ts', text.split('\n'), 6, 7)).toBeNull()
  })

  test('one that is left out on some machines only runs on the others', () => {
    const python = '@pytest.mark.skipif(sys.platform == "win32", reason="no")\ndef test_limit():\n    assert limit() == 500\n'
    const go = 'func TestLimit(t *testing.T) {\n\tif testing.Short() {\n\t\tt.Skip("slow")\n\t}\n\tcheck(t, 500)\n}'
    const java = '@DisabledOnOs(OS.WINDOWS)\n@Test\nvoid limit() {\n    assertEquals(500, limit());\n}'
    const script = "it.skipIf(isWindows)('limit', () => {\n  expect(limit()).toBe(500)\n})"
    expect([offAt('tests/test_a.py', python, '500'), offAt('a_test.go', go, '500'), offAt('src/test/A.java', java, '500'), offAt('a.test.ts', script, '500')]).toEqual([null, null, null, null])
  })

  test('words that only look like a mark, and a mark of the next test', () => {
    const text = "it('skips what is paid', () => {\n  const skip = 500\n  expect(list.skip(skip)).toEqual([])\n})\nit.skip('cap', () => {\n  expect(cap()).toBe(900)\n})"
    expect(offAt('a.test.ts', text, 'list.skip')).toBeNull()
    expect(offAt('a.test.ts', text, 'const skip')).toBeNull()
  })

  test('code that is no test has no such state, whatever stands in it', () => {
    expect(testCodeState('src/skip.ts', ["it.skip('x', () => {", '  run()', '})'], 2, 2)).toBeNull()
    expect(testCodeState('src/a.test.ts', ['expect(1).toBe(1)'], 1, 1)).toBe('on')
    // a language whose test tools are not known: a comment is seen, a mark is not
    expect(testCodeState('tests/refund.xyz', ['// limit 900'], 1, 1)).toBe('off')
    expect(testCodeState('tests/refund.xyz', ['limit 500'], 1, 1)).toBe('on')
  })
})
