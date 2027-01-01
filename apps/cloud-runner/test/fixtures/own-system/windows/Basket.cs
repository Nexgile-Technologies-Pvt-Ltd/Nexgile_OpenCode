using System;
using System.Configuration;

namespace Shop
{
    /// <summary>A basket of .NET Framework 4.8: its discount stands in App.config, which only that framework reads like this.</summary>
    public static class Basket
    {
        public static decimal Total(int pieces, decimal price)
        {
            decimal discount = decimal.Parse(ConfigurationManager.AppSettings["discount"]);
            decimal total = pieces * price;
            return pieces >= 3 ? total * (100 - discount) / 100 : total;
        }
    }
}
