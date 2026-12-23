Public Class SiteMaster
    Inherits MasterPage

    Protected Sub mnuMain_MenuItemClick(sender As Object, e As MenuEventArgs)
        If e.Item.Value = "logout" Then FormsAuthentication.SignOut()
    End Sub
End Class
