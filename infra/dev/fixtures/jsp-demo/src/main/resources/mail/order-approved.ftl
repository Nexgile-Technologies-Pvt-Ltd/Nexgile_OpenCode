<#-- sent by OrderService.approve -->
<#macro footer>
<p>Order desk, office supplies</p>
</#macro>
<p>Hello ${requestedBy},</p>
<p>order ${id?c} over ${total} EUR is approved.</p>
<#if total gt 1000>
<p>It is delivered on a pallet: please be at the gate.</p>
</#if>
<#if comment?has_content>
<p>${comment}</p>
</#if>
<@footer/>
