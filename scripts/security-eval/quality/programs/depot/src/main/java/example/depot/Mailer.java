package example.depot;

public interface Mailer {
  void send(String to, String subject, String text);
}
