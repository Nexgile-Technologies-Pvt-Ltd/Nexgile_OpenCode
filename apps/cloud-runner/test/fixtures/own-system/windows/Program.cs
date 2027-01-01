using System;

namespace Shop
{
    internal static class Program
    {
        private static int Main(string[] args)
        {
            if (args.Length == 1 && args[0] == "test")
            {
                int failed = 0;
                failed += Check("two pieces have no discount", Basket.Total(2, 5m), 10m);
                failed += Check("three pieces have one", Basket.Total(3, 5m), 13.5m);
                Console.WriteLine(failed == 0 ? "2 tests passed on " + Environment.OSVersion.Platform : failed + " tests failed");
                return failed;
            }
            Console.WriteLine("Total: " + Basket.Total(int.Parse(args[0]), 5m).ToString(System.Globalization.CultureInfo.InvariantCulture));
            return 0;
        }

        private static int Check(string what, decimal is_, decimal wanted)
        {
            if (is_ == wanted) return 0;
            Console.WriteLine("FAILED: " + what + ": " + is_);
            return 1;
        }
    }
}
