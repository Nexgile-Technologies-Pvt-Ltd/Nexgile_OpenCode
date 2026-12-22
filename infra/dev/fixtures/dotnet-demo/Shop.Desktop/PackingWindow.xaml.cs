using System.Windows;

namespace Shop.Desktop
{
    public partial class PackingWindow : Window
    {
        private const decimal MaxWeight = 30m;

        private void btnPack_Click(object sender, RoutedEventArgs e)
        {
            if (decimal.Parse(txtWeight.Text) > MaxWeight) MessageBox.Show("Two parcels");
        }
    }
}
