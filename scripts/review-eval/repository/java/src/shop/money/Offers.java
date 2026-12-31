package shop.money;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;

/** Offers of suppliers for one article. */
public final class Offers {
  public record Offer(String supplier, Price price, int days) {}

  private Offers() {}

  /** The cheapest; of two with the same price the one that comes sooner. */
  public static Optional<Offer> best(Collection<Offer> offers) {
    return offers.stream().min(Comparator.comparing(Offer::price).thenComparingInt(Offer::days));
  }

  /** The cheapest first. The list that comes in stays as it is. */
  public static List<Offer> sorted(Collection<Offer> offers) {
    List<Offer> sorted = new ArrayList<>(offers);
    sorted.sort(Comparator.comparing(Offer::price).thenComparingInt(Offer::days));
    return sorted;
  }

  /** Offers that come within so many days. */
  public static List<Offer> within(Collection<Offer> offers, int days) {
    return offers.stream().filter(offer -> offer.days() <= days).toList();
  }
}
