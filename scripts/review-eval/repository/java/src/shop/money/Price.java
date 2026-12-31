package shop.money;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Objects;

/** An amount in one currency, always with two places. It never changes. */
public final class Price implements Comparable<Price> {
  private final BigDecimal amount;
  private final String currency;

  public Price(BigDecimal amount, String currency) {
    this.amount = amount.setScale(2, RoundingMode.HALF_EVEN);
    this.currency = Objects.requireNonNull(currency);
  }

  public static Price of(String amount, String currency) {
    return new Price(new BigDecimal(amount), currency);
  }

  public Price plus(Price other) {
    if (!currency.equals(other.currency)) throw new IllegalArgumentException("two currencies");
    return new Price(amount.add(other.amount), currency);
  }

  public Price times(int count) {
    return new Price(amount.multiply(BigDecimal.valueOf(count)), currency);
  }

  @Override
  public int compareTo(Price other) {
    if (!currency.equals(other.currency)) throw new IllegalArgumentException("two currencies");
    return amount.compareTo(other.amount);
  }

  @Override
  public boolean equals(Object other) {
    return other instanceof Price price && amount.equals(price.amount) && currency.equals(price.currency);
  }

  @Override
  public int hashCode() {
    return Objects.hash(amount, currency);
  }

  @Override
  public String toString() {
    return amount + " " + currency;
  }
}
