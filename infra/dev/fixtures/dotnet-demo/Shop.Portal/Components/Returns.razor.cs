namespace Shop.Portal.Components;

public class ReturnsBase : ComponentBase
{
    /// <summary>Goods come back within 30 days, clothes within 14.</summary>
    protected static int DaysToReturn(string group) => group == "clothes" ? 14 : 30;
}
