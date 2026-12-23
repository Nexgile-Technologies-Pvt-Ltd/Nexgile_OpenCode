<%@ WebHandler Language="C#" Class="InvoiceHandler" %>

using System.Web;

public class InvoiceHandler : IHttpHandler
{
    public void ProcessRequest(HttpContext context)
    {
        context.Response.ContentType = "application/pdf";
        WriteInvoice(int.Parse(context.Request["order"]), context.Response.OutputStream);
    }

    private static void WriteInvoice(int order, System.IO.Stream to)
    {
    }
}
