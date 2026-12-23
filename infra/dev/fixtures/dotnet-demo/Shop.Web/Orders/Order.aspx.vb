Imports System.Configuration
Imports Shop.Data

''' <summary>One order: its lines, its discount and its history.</summary>
Partial Public Class OrderPage
    Inherits System.Web.UI.Page

    Private Const RegularCustomerYears As Integer = 3

    Public Property [Date] As DateTime

    Protected Sub Page_Load(ByVal sender As Object, ByVal e As EventArgs) Handles Me.Load
        If Not IsPostBack Then ShowOrder(CInt(Request.QueryString("id")))
    End Sub

    Protected Sub btnSave_Click(sender As Object, e As EventArgs)
        Dim discount As Decimal = CDec(txtDiscount.Text)
        If discount > MaxDiscount() AndAlso Not chkApprove.Checked Then
            valDiscount.IsValid = False
            Return
        End If
        SaveOrder(discount)
    End Sub

    Protected Sub lines_LineAdded(sender As Object, e As EventArgs)
        ShowOrder(CurrentOrder.Id)
    End Sub

    ' A customer of three years gets five percent on top of the list
    PRIVATE FUNCTION MaxDiscount() AS DECIMAL
        Dim limit = CDec(ConfigurationManager.AppSettings("MaxDiscountPercent"))
        If CurrentOrder.Customer.Years >= RegularCustomerYears Then limit += 5D
        Return limit
    END FUNCTION

    Private Sub SaveOrder(discount As Decimal)
        Using db As New ShopEntities()
            CurrentOrder.Discount = discount
            db.SaveChanges()
        End Using
    End Sub

    Private Sub ShowOrder(id As Integer)
        litNumber.Text = id.ToString("D6")
    End Sub
End Class
