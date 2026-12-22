<%@ Control Language="C#" ClassName="OrderLines" %>
<script runat="server">
    public event EventHandler LineAdded;

    protected void btnAdd_Click(object sender, EventArgs e)
    {
        // Ten of a kind are the least for a wholesale customer
        if (Quantity < 10 && Customer.IsWholesale) return;
        LineAdded(this, EventArgs.Empty);
    }
</script>
<asp:TextBox ID="txtQuantity" runat="server" />
<asp:Button ID="btnAdd" runat="server" Text="Add" OnClick="btnAdd_Click" />
