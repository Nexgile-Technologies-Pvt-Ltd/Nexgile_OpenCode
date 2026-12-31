import java.awt.*;
import java.nio.file.*;
import javax.swing.*;

/** The till of the screen's container test, in Java: a text, a button, and what was sold in a file. */
public class Till {
  public static void main(String[] args) {
    SwingUtilities.invokeLater(() -> {
      JFrame window = new JFrame("Till Java");
      JTextField text = new JTextField(30);
      JLabel sold = new JLabel("Nothing sold");
      JButton sell = new JButton("New sale");
      JPanel page = new JPanel(new BorderLayout(8, 8));
      sell.addActionListener(event -> {
        sold.setText("Sold: " + text.getText());
        page.setBackground(new Color(0xBFE8C8).equals(page.getBackground()) ? Color.WHITE : new Color(0xBFE8C8));
        try {
          Files.writeString(Path.of(args[0]), text.getText());
        } catch (Exception problem) {
          sold.setText(problem.toString());
        }
      });
      page.setBackground(Color.WHITE);
      page.setBorder(BorderFactory.createEmptyBorder(16, 16, 16, 16));
      page.add(text, BorderLayout.NORTH);
      page.add(sold, BorderLayout.CENTER);
      page.add(sell, BorderLayout.SOUTH);
      window.add(page);
      window.setSize(520, 300);
      window.setLocationRelativeTo(null);
      window.setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
      window.setVisible(true);
      text.requestFocusInWindow();
    });
  }
}
