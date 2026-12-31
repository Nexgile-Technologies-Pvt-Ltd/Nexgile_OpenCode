package shop.booking;

import java.time.Duration;
import java.time.Instant;

/** What the person at the desk presses. */
public final class Desk {
  private final Calendar calendar;

  public Desk(Calendar calendar) {
    this.calendar = calendar;
  }

  /** Who is in the room now, or "free". */
  public String now(Instant moment) {
    return calendar.at(moment).map(Calendar.Booking::guest).orElse("free");
  }

  public String book(String guest, Instant from, Duration length) {
    return calendar.book(new Calendar.Booking(guest, from, from.plus(length))) ? "booked" : "taken";
  }
}
