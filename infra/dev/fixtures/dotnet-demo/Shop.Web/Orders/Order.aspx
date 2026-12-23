<%@ Page Title="Order" Language="vb" MasterPageFile="~/Site.Master" AutoEventWireup="false"
    CodeBehind="Order.aspx.vb" Inherits="Shop.Web.OrderPage" %>
<%@ Register Src="~/Controls/OrderLines.ascx" TagPrefix="shop" TagName="OrderLines" %>

<asp:Content ContentPlaceHolderID="Main" runat="server">
  <%-- The old basket: <asp:Button ID="btnBasket" runat="server" OnClick="btnBasket_Click" /> --%>
  <h1>Order <asp:Literal ID="litNumber" runat="server" /></h1>

  <shop:OrderLines ID="lines" runat="server" OnLineAdded="lines_LineAdded" />

  <label for="txtDiscount">Discount in percent</label>
  <asp:TextBox ID="txtDiscount" runat="server" Columns="4" />
  <asp:RangeValidator ID="valDiscount" runat="server" ControlToValidate="txtDiscount" Type="Double"
      MinimumValue="0" MaximumValue="25"
      ErrorMessage="A discount of more than 25 percent needs a new price list." />

  <% If User.IsInRole("Manager") Then %>
    <asp:CheckBox ID="chkApprove" runat="server" Text="Approve the discount" />
  <% End If %>

  <asp:GridView ID="grdHistory" runat="server" AutoGenerateColumns="false" DataSourceID="dsHistory">
    <Columns>
      <asp:BoundField DataField="ChangedAt" HeaderText="Changed" />
      <asp:TemplateField>
        <ItemTemplate>
          <a href='<%# "Order.aspx?id=" + Eval("OrderId") %>'><%# Eval("OrderId") %></a>
        </ItemTemplate>
      </asp:TemplateField>
    </Columns>
  </asp:GridView>
  <asp:SqlDataSource ID="dsHistory" runat="server" SelectCommand="usp_OrderHistory" SelectCommandType="StoredProcedure"
      ConnectionString="Data Source=sql.shop.test;Initial Catalog=Shop;User ID=shop_web;Password=example-only-1" />

  <asp:Button
      ID="btnSave"
      runat="server"
      Text="Save"
      OnClientClick="return confirm('Save the order?');"
      OnClick="btnSave_Click" />
</asp:Content>
