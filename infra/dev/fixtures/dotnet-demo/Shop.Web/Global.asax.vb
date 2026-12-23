Public Class Global_asax
    Inherits System.Web.HttpApplication

    Sub Application_Start(ByVal sender As Object, ByVal e As EventArgs)
        PriceService.LoadPriceLists(Server.MapPath("~/PriceLists"))
    End Sub

End Class
