/* The till of the screen's container test, in GTK 3: a text, a button, and what was sold in the file argv[1]. */
#include <gtk/gtk.h>
#include <stdio.h>

static GtkWidget *text, *sold, *window;
static const char *file;
static gboolean green;

static void sell(GtkWidget *button, gpointer nothing) {
  const char *what = gtk_entry_get_text(GTK_ENTRY(text));
  char *said = g_strdup_printf("Sold: %s", what);
  gtk_label_set_text(GTK_LABEL(sold), said);
  g_free(said);
  green = !green;
  GtkCssProvider *style = gtk_css_provider_new();
  gtk_css_provider_load_from_data(style, green ? "window { background: #bfe8c8; }" : "window { background: #ffffff; }", -1, NULL);
  gtk_style_context_add_provider(gtk_widget_get_style_context(window), GTK_STYLE_PROVIDER(style), GTK_STYLE_PROVIDER_PRIORITY_USER);
  FILE *out = fopen(file, "w");
  if (out) { fputs(what, out); fclose(out); }
}

int main(int argc, char **argv) {
  gtk_init(&argc, &argv);
  file = argv[1];
  window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
  gtk_window_set_title(GTK_WINDOW(window), "Till GTK");
  gtk_window_set_default_size(GTK_WINDOW(window), 520, 300);
  gtk_container_set_border_width(GTK_CONTAINER(window), 16);
  g_signal_connect(window, "destroy", G_CALLBACK(gtk_main_quit), NULL);
  GtkWidget *page = gtk_box_new(GTK_ORIENTATION_VERTICAL, 8);
  text = gtk_entry_new();
  sold = gtk_label_new("Nothing sold");
  GtkWidget *button = gtk_button_new_with_label("New sale");
  g_signal_connect(button, "clicked", G_CALLBACK(sell), NULL);
  gtk_box_pack_start(GTK_BOX(page), text, FALSE, FALSE, 0);
  gtk_box_pack_start(GTK_BOX(page), sold, TRUE, TRUE, 0);
  gtk_box_pack_end(GTK_BOX(page), button, FALSE, FALSE, 0);
  gtk_container_add(GTK_CONTAINER(window), page);
  gtk_widget_show_all(window);
  gtk_main();
  return 0;
}
