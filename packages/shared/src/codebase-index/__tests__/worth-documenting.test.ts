import { describe, expect, test } from 'bun:test'
import { isTestPath, isWorthDocumenting } from '../worth-documenting.ts'

describe('isTestPath (RPO-8)', () => {
  test.each([
    'src/refunds/__tests__/refund.ts',
    'tests/refunds/helpers.ts',
    'src/test/java/com/acme/Refunds.java',
    'Acme.Refunds.Tests/Refund.cs',
    'apps/web/e2e/refunds.ts',
    'src/refunds/refund.test.ts',
    'src/refunds/refund.spec.tsx',
    'src/refunds/refund.integration.ts',
    'ember/refund-test.js',
    'pay/refunds_test.go',
    'spec/models/refund_spec.rb',
    'tools/test_refunds.py',
    'tools/conftest.py',
    'src/RefundTest.java',
    'src/RefundTests.cs',
    'src/RefundIT.java',
    'src/RefundSpec.scala',
    'src/Fixtures/refund.php',
    'features/checkout.feature',
    // what Storybook shows
    'src/components/Button.stories.tsx',
    'src/pages/Pay.interaction.stories.ts',
    'web/.storybook/preview.tsx',
    // a folder of tests with its words apart, and what tests share (magma/magma)
    'lte/gateway/python/integ_tests/s1aptests/s1ap_wrapper.py',
    'cloud/go/test_utils/identity.go',
    'gateway/relay/mocks/client.go',
    'tests-e2e/integration-tests/login/steps.rb',
    'web/__snapshots__/a.ts',
  ])('%s is a test', path => expect(isTestPath(path)).toBe(true))

  test.each([
    'src/refunds/refund.ts',
    'src/spec/parser.ts',
    'src/specs/projects.ts',
    'src/attest/service.ts',
    'src/contest/Contest.java',
    'src/catalogue/ProductSpec.java',
    'src/testing.ts',
    'src/latest.go',
    'src/fixtures.ts',
    'src/feature.ts',
    'src/Audit.java',
    'src/pages/stories.ts',
    'src/stories/Story.tsx',
    'src/snapshots/restore.ts',
    'nms/mock/server.js',
    'src/contests/list.ts',
  ])('%s is not', path => expect(isTestPath(path)).toBe(false))
})

describe('isWorthDocumenting (RPO-8)', () => {
  test.each(['src/refunds/refund.ts', 'web/checkout.tsx', 'views/refund.jsp', 'db/refunds.sql', 'db/refund.pkb', 'prisma/schema.prisma', 'styles/pay.scss', 'src/ünïcødé/文件.py', 'main.go', 'cobol/PAY001.cbl', 'jcl/PAYJOB', 'asm/DATECONV.asm', 'web/src/app/app.config.ts', 'src/config.ts', 'scripts/release.main.kts', 'src/build.ts'])('%s', path =>
    expect(isWorthDocumenting(path)).toBe(true),
  )

  test.each(['src/refunds/refund.test.ts', 'src/refunds/README.md', 'package.json', '.github/workflows/ci.yml', 'Dockerfile', 'build.gradle', 'desk/build.gradle.kts', 'settings.gradle.kts', 'web/vite.config.ts', 'web/vitest.unit.config.mts', 'web/webpack.prod.js', 'karma.conf.js', 'gulpfile.babel.js', 'tools/setup.py', 'native/build.rs', 'ios/Package.swift', 'icons/pay.svg', 'logo.png', 'data.unknowntype', 'LICENSE', 'Makefile', 'test/PAY001', ''])(
    'not %s',
    path => expect(isWorthDocumenting(path)).toBe(false),
  )
})
