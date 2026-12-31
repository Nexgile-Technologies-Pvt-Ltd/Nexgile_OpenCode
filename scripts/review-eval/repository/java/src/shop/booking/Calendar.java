package shop.booking;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

/** Bookings of one room. Many threads use one calendar at the same moment. */
public final class Calendar {
  /** From {@code from} on, up to but without {@code to}. */
  public record Booking(String guest, Instant from, Instant to) {
    public Booking {
      Objects.requireNonNull(guest);
      if (!from.isBefore(to)) throw new IllegalArgumentException("a booking ends after it begins");
    }

    boolean overlaps(Booking other) {
      return from.isBefore(other.to) && other.from.isBefore(to);
    }
  }

  private final List<Booking> bookings = new ArrayList<>();

  /** Books the room, or answers false when somebody has it at that time. */
  public synchronized boolean book(Booking wanted) {
    for (Booking booking : bookings) {
      if (booking.overlaps(wanted)) return false;
    }
    bookings.add(wanted);
    return true;
  }

  public synchronized Optional<Booking> at(Instant moment) {
    return bookings.stream().filter(b -> !moment.isBefore(b.from()) && moment.isBefore(b.to())).findFirst();
  }

  /** Takes back every booking of a guest and answers how many there were. */
  public synchronized int cancelAll(String guest) {
    int before = bookings.size();
    bookings.removeIf(b -> b.guest().equals(guest));
    return before - bookings.size();
  }

  public synchronized List<Booking> all() {
    return List.copyOf(bookings);
  }
}
