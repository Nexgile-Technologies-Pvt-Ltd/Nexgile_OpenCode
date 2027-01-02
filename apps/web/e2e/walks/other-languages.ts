/**
 * Six small made-up shops in languages whose tools a workspace does not have, each with packages from its public registry and the same mistake: an order of exactly
 * 100 euros is not sent for free. Its own tests do not look at that amount. For the walk `real-other-languages`.
 */
import type { BuildHosts } from '@nexgile/shared/sandbox/build-hosts'
import type { Files } from './commit.ts'

export interface OtherLanguage {
  name: string
  files: Files
  /** What its tests are started with, as its README says. */
  test: string
  /** The file with the mistake, and how it reads when it is repaired. */
  where: string
  isRight: RegExp
  /** The button in Settings > Network access that allows its addresses. */
  button: BuildHosts['id']
}

const readme = (name: string, test: string) => `# ${name}\n\nWhat we charge for sending an order.\n\nRun the tests with \`${test}\`.\n`
const shop = (name: string, test: string, files: Files): Pick<OtherLanguage, 'name' | 'test' | 'files'> => ({ name, test, files: { 'README.md': readme(name, test), ...files } })

export const OTHER_LANGUAGES: readonly OtherLanguage[] = [
  {
    ...shop('Java', 'mvn test', {
      '.gitignore': 'target/\n',
      'pom.xml': `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>test.example</groupId>
  <artifactId>shipping</artifactId>
  <version>1.0.0</version>
  <properties>
    <maven.compiler.release>21</maven.compiler.release>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>
  <dependencies>
    <dependency>
      <groupId>org.apache.commons</groupId>
      <artifactId>commons-lang3</artifactId>
      <version>3.17.0</version>
    </dependency>
    <dependency>
      <groupId>org.junit.jupiter</groupId>
      <artifactId>junit-jupiter</artifactId>
      <version>5.11.4</version>
      <scope>test</scope>
    </dependency>
  </dependencies>
  <build>
    <plugins>
      <plugin>
        <artifactId>maven-surefire-plugin</artifactId>
        <version>3.5.2</version>
      </plugin>
    </plugins>
  </build>
</project>
`,
      'src/main/java/test/example/Shipping.java': `package test.example;

import java.math.BigDecimal;
import org.apache.commons.lang3.Validate;

public final class Shipping {
    private static final BigDecimal FREE_FROM = new BigDecimal("100.00");
    private static final BigDecimal PRICE = new BigDecimal("4.90");

    private Shipping() {}

    /** What we charge for sending an order of this amount. */
    public static BigDecimal priceFor(BigDecimal order) {
        Validate.isTrue(order.signum() >= 0, "an order is not negative");
        return order.compareTo(FREE_FROM) > 0 ? BigDecimal.ZERO : PRICE;
    }
}
`,
      'src/test/java/test/example/ShippingTest.java': `package test.example;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class ShippingTest {
    @Test
    void aSmallOrderPaysForShipping() {
        assertEquals(new BigDecimal("4.90"), Shipping.priceFor(new BigDecimal("20.00")));
    }

    @Test
    void aLargeOrderIsSentForFree() {
        assertEquals(BigDecimal.ZERO, Shipping.priceFor(new BigDecimal("150.00")));
    }
}
`,
    }),
    where: 'src/main/java/test/example/Shipping.java',
    isRight: /compareTo\(FREE_FROM\)\s*>=\s*0|compareTo\(FREE_FROM\)\s*<\s*0\s*\?\s*PRICE/,
    button: 'java',
  },
  {
    ...shop('Go', 'go test ./...', {
      'go.mod': 'module example.test/shipping\n\ngo 1.25.0\n\nrequire github.com/google/uuid v1.6.0\n',
      'go.sum': 'github.com/google/uuid v1.6.0 h1:NIvaJDMOsjHA8n1jAhLSgzrAzy1Hgr+hNrb57e+94F0=\ngithub.com/google/uuid v1.6.0/go.mod h1:TIyPZe4MgqvfeYDBFedMoGGpEw/LqOeaOT+nhxU+yHo=\n',
      'shipping.go': `package shipping

import "github.com/google/uuid"

const (
	freeFrom = 100_00
	price    = 4_90
)

// PriceFor answers what we charge, in cents, for sending an order of this many cents, and a number for the parcel.
func PriceFor(order int) (parcel string, cents int) {
	if order > freeFrom {
		return uuid.NewString(), 0
	}
	return uuid.NewString(), price
}
`,
      'shipping_test.go': `package shipping

import "testing"

func TestPriceFor(t *testing.T) {
	for order, want := range map[int]int{20_00: 4_90, 150_00: 0} {
		if parcel, got := PriceFor(order); got != want || len(parcel) != 36 {
			t.Errorf("PriceFor(%d) = %q, %d; want %d", order, parcel, got, want)
		}
	}
}
`,
    }),
    where: 'shipping.go',
    isRight: /order\s*>=\s*freeFrom|order\s*<\s*freeFrom/,
    button: 'go',
  },
  {
    ...shop('Rust', 'cargo test', {
      '.gitignore': 'target/\n',
      'Cargo.toml': '[package]\nname = "shipping"\nversion = "0.1.0"\nedition = "2024"\n\n[dependencies]\nitoa = "=1.0.15"\n',
      'src/lib.rs': `const FREE_FROM: u32 = 100_00;
const PRICE: u32 = 4_90;

/// What we charge, in cents, for sending an order of this many cents, as it stands on the label.
pub fn price_for(order: u32) -> String {
    let cents = if order > FREE_FROM { 0 } else { PRICE };
    itoa::Buffer::new().format(cents).to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_small_order_pays_for_shipping() {
        assert_eq!(price_for(20_00), "490");
    }

    #[test]
    fn a_large_order_is_sent_for_free() {
        assert_eq!(price_for(150_00), "0");
    }
}
`,
    }),
    where: 'src/lib.rs',
    isRight: /order\s*>=\s*FREE_FROM|order\s*<\s*FREE_FROM/,
    button: 'rust',
  },
  {
    ...shop('C#', 'dotnet test', {
      '.gitignore': 'bin/\nobj/\n',
      'Shipping.csproj': `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <IsPackable>false</IsPackable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />
    <PackageReference Include="xunit" Version="2.9.3" />
    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.4" />
  </ItemGroup>
</Project>
`,
      'Shipping.cs': `namespace Shop;

public static class Shipping
{
    private const decimal FreeFrom = 100.00m;
    private const decimal Price = 4.90m;

    /// <summary>What we charge for sending an order of this amount.</summary>
    public static decimal PriceFor(decimal order) => order > FreeFrom ? 0m : Price;
}
`,
      'ShippingTests.cs': `using Xunit;

namespace Shop;

public class ShippingTests
{
    [Theory]
    [InlineData(20, 4.90)]
    [InlineData(150, 0)]
    public void Charges_for_small_orders_only(double order, double price) =>
        Assert.Equal((decimal)price, Shipping.PriceFor((decimal)order));
}
`,
    }),
    where: 'Shipping.cs',
    isRight: /order\s*>=\s*FreeFrom|order\s*<\s*FreeFrom/,
    button: 'dotnet',
  },
  {
    ...shop('PHP', 'vendor/bin/phpunit', {
      '.gitignore': 'vendor/\n.phpunit.cache/\n',
      'composer.json': '{\n    "name": "example/shipping",\n    "type": "project",\n    "require": { "php": ">=8.3" },\n    "require-dev": { "phpunit/phpunit": "^12.0" },\n    "autoload": { "psr-4": { "Shop\\\\": "src/" } }\n}\n',
      'phpunit.xml': '<?xml version="1.0" encoding="UTF-8"?>\n<phpunit bootstrap="vendor/autoload.php" colors="false">\n    <testsuites>\n        <testsuite name="shop"><directory>tests</directory></testsuite>\n    </testsuites>\n</phpunit>\n',
      'src/Shipping.php': `<?php

declare(strict_types=1);

namespace Shop;

final class Shipping
{
    private const FREE_FROM = 100_00;
    private const PRICE = 4_90;

    /** What we charge, in cents, for sending an order of this many cents. */
    public static function priceFor(int $order): int
    {
        return $order > self::FREE_FROM ? 0 : self::PRICE;
    }
}
`,
      'tests/ShippingTest.php': `<?php

declare(strict_types=1);

use PHPUnit\\Framework\\TestCase;
use Shop\\Shipping;

final class ShippingTest extends TestCase
{
    public function testASmallOrderPaysForShipping(): void
    {
        self::assertSame(4_90, Shipping::priceFor(20_00));
    }

    public function testALargeOrderIsSentForFree(): void
    {
        self::assertSame(0, Shipping::priceFor(150_00));
    }
}
`,
    }),
    where: 'src/Shipping.php',
    isRight: /\$order\s*>=\s*self::FREE_FROM|\$order\s*<\s*self::FREE_FROM/,
    button: 'php',
  },
  {
    ...shop('Ruby', 'bundle exec rake test', {
      Gemfile: 'source "https://rubygems.org"\n\ngem "minitest", "~> 5.25"\ngem "rake", "~> 13.2"\n',
      Rakefile: 'require "minitest/test_task"\n\nMinitest::TestTask.create(:test) { |t| t.test_globs = ["test/*_test.rb"] }\n',
      'lib/shipping.rb': `# What we charge for sending an order. Amounts are in cents.
module Shipping
  FREE_FROM = 100_00
  PRICE = 4_90

  def self.price_for(order)
    order > FREE_FROM ? 0 : PRICE
  end
end
`,
      'test/shipping_test.rb': `require "minitest/autorun"
require_relative "../lib/shipping"

class ShippingTest < Minitest::Test
  def test_a_small_order_pays_for_shipping
    assert_equal 4_90, Shipping.price_for(20_00)
  end

  def test_a_large_order_is_sent_for_free
    assert_equal 0, Shipping.price_for(150_00)
  end
end
`,
    }),
    where: 'lib/shipping.rb',
    isRight: /order\s*>=\s*FREE_FROM|order\s*<\s*FREE_FROM/,
    button: 'ruby',
  },
]
