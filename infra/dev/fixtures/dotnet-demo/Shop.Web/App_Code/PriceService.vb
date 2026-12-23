Imports System.Web.Services

<WebService(Namespace:="http://shop.test/prices")> _
Public Class PriceService
    Inherits WebService

    <WebMethod()> Public Function PriceOf(ByVal article As String, ByVal quantity As Integer) As Decimal
        Return Lists.Current.Find(article).For(quantity)
    End Function

    Public Shared Sub LoadPriceLists(folder As String)
        Lists.ReadFrom(folder)
    End Sub
End Class

Public Module Lists
    Public ReadOnly Property Current As PriceList
        Get
            Return newest
        End Get
    End Property
End Module

Public Structure PriceList
    Public Interface ISource
        Function Read(path As String) As PriceList
    End Interface

    Public Enum Kind
        Retail
        Wholesale
    End Enum
End Structure
