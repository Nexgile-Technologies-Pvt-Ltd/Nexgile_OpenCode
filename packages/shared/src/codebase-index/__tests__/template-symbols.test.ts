/**
 * CIX-3: what the index keeps of a page or template (template-symbols.ts): two small files of each type, what makes a
 * condition a rule, a page without a rule, and inputs that a slow pattern would hang on.
 */
import { describe, expect, it } from 'bun:test'
import { extractSymbols, hasSymbolRules } from '../symbols.ts'
import { isRule, isVelocity, TEMPLATE_LANGUAGES } from '../template-symbols.ts'

/** `line kind name [fields]` of every symbol. */
const read = (path: string, text: string): string[] =>
  extractSymbols(path, text.split('\n')).map(s => `${s.line} ${s.kind} ${s.name}${s.fields ? ` [${s.fields.join(' ')}]` : ''}`)

describe('two files of each type', () => {
  const FILES: Array<[path: string, text: string, symbols: string[]]> = [
    ['orders/approve.jsp', `<%@ include file="header.jspf" %>
<%!
  private static final int LIMIT = 500;
  String shortName(String person) throws java.io.IOException {
    return person;
  }
%>
<sec:authorize access="hasRole('MANAGER')">
  <form action="<c:url value="/orders/approve"/>" method="post">
    <input type="text" name="comment">
    <select name="reason"></select>
  </form>
</sec:authorize>
<c:if test="\${order.total gt 500 and order.status eq 'OPEN'}">needs a second name</c:if>
<c:if test="\${not empty orders}">some</c:if>`,
      ['4 method shortName', "8 condition hasRole('MANAGER')", '9 form /orders/approve [comment reason]', "14 condition order.total gt 500 and order.status eq 'OPEN'"]],
    ['legacy/list.jsp', `<%
  if (session.getAttribute("role").equals("ADMIN") && days > 30) {
%>
<html:form action="/deleteOrder.do">
  <html:text property="orderId"/>
</html:form>
<% } if (orders != null) { %>
<logic:equal name="user" property="level" value="GOLD">free delivery</logic:equal>
<logic:present role="auditor">log</logic:present>
<logic:notEmpty name="orders">list</logic:notEmpty>
<!-- <c:if test="\${user.role == 'NOBODY'}"> is commented out -->`,
      ['2 condition session.getAttribute("role").equals("ADMIN") && days > 30', '4 form /deleteOrder.do [orderId]', "8 condition user.level == 'GOLD'", '9 condition role auditor']],
    ['a/invoice.jspx', `<jsp:root xmlns:jsp="http://java.sun.com/JSP/Page">
  <jsp:declaration>public int daysLeft(Date due) {</jsp:declaration>
  <jsp:scriptlet>if (invoice.isOverdue()) {</jsp:scriptlet>
</jsp:root>`, ['2 method daysLeft', '3 condition invoice.isOverdue()']],
    ['a/b.jspx', `<c:when test="\${amount lt 10}">small</c:when>`, ['1 condition amount lt 10']],
    ['parts/head.jspf', `<shiro:hasRole name="manager">\n<a href="/admin">Admin</a>\n</shiro:hasRole>`, ['1 condition hasRole manager']],
    ['parts/foot.jspf', `<shiro:lacksPermission name="order:approve">read only</shiro:lacksPermission>`, ['1 condition lacksPermission order:approve']],
    ['tags/status.tag', `<%@ attribute name="value" %>\n<c:if test="\${value == 'OPEN'}">open</c:if>`, ["2 condition value == 'OPEN'"]],
    ['tags/field.tag', `<%@ attribute name="label" %>\n<label>\${label}</label><jsp:doBody/>`, []],
    ['tags/a.tagx', `<c:if test="\${order.locked}">locked</c:if>`, ['1 condition order.locked']],
    ['tags/b.tagx', `<form:form modelAttribute="order"><form:input path="total"/></form:form>`, ['1 form order [total]']],
    ['tags/a.tagf', `<c:if test="\${user.admin}">x</c:if>`, ['1 condition user.admin']],
    ['tags/b.tagf', `<c:if test="\${user.name != null}">x</c:if>`, []],
    ['grails-app/views/order/show.gsp', `<%@ page import="com.acme.OrderState" %>
%{-- <g:if test="\${order.total > 900}">an old rule</g:if> --}%
<g:if test="\${order.total > 500 && order.state == OrderState.OPEN}">needs a second name</g:if>
<g:elseif test="\${editable}">edit</g:elseif>
<g:if test="\${flash.message}">said</g:if>
<sec:ifAnyGranted roles="ROLE_MANAGER,ROLE_OWNER">
  <g:form controller="order" action="approve" method="post">
    <g:hiddenField name="id" value="\${order.id}"/>
    <g:textField name="comment"/>
  </g:form>
</sec:ifAnyGranted>
<g:form class="validate">
  <g:select name="reason" from="\${reasons}"/>
  <g:actionSubmit action="cancel" value="Cancel the order"/>
  <g:actionSubmit action="hold" value="Hold it"/>
</g:form>
<g:form action="search"><input type="text" name="q"></g:form>
<% if (order.customer.blocked && order.total > 0) { %>blocked<% } %>`,
      ['3 condition order.total > 500 && order.state == OrderState.OPEN', '4 condition editable', '6 condition ifAnyGranted ROLE_MANAGER,ROLE_OWNER',
        '7 form order/approve [id comment]', '12 form cancel [reason hold]', '17 form search [q]', '18 condition order.customer.blocked && order.total > 0']],
    ['grails-app/views/order/_row.gsp', `<g:each in="\${orders}" var="o"><tr class="\${o.odd ? 'odd' : 'even'}"><td>\${o.name}</td></tr></g:each>
<g:uploadForm controller="import" action="save"><input type="file" name="sheet"/></g:uploadForm><g:textField name="outside"/>`, ['2 form import/save [sheet]']],
    ['WEB-INF/shop.tld', `<taglib>
  <short-name>shop</short-name>
  <tag>
    <name>amount</name>
    <attribute><name>value</name></attribute>
  </tag>
  <tag-file><name>status</name><path>/WEB-INF/tags/status.tag</path></tag-file>
</taglib>`, ['4 function amount', '7 function status']],
    ['WEB-INF/fn.tld', `<taglib>\n<function>\n<name>initials</name>\n</function>\n</taglib>`, ['3 function initials']],
    ['web/return.xhtml', `<h:form id="returnForm">
  <h:inputText id="reason" value="#{bean.reason}"/>
  <h:commandButton value="Send" action="#{bean.send}" disabled="#{bean.days gt 30}"/>
</h:form>
<h:panelGroup rendered="#{sec:areAnyGranted('ROLE_MANAGER')}"/>
<h:panelGroup rendered="#{not empty bean.messages}"/>`,
      ['1 form returnForm [reason bean.send]', '3 condition disabled when bean.days gt 30', "5 condition sec:areAnyGranted('ROLE_MANAGER')"]],
    ['web/plain.xhtml', `<ui:composition template="/layout.xhtml"><p>Hello</p></ui:composition>`, []],
    ['mail/approved.ftl', `<#macro footer company="Shop">
</#macro>
<#function fullName person><#return person.first></#function>
<#if order.total gt 1000>pallet</#if>
<#if (order.total > 5000) && user.role == "manager">two</#if>
<#if comment?has_content>\${comment}</#if>
<@security.authorize access="hasRole('MANAGER')">x</@security.authorize>
<form action="/orders/\${order.id}/approve"><input name="note"></form>`,
      ['1 function footer', '3 function fullName', '4 condition order.total gt 1000', '5 condition (order.total > 5000) && user.role == "manager"', "7 condition hasRole('MANAGER')", '8 form /orders/{order.id}/approve [note]']],
    ['mail/b.ftl', `<#-- <#if user.admin> --><#list orders as o>\${o.id}</#list>`, []],
    ['web/a.ftlh', `[#if user.admin][/#if]\n[#macro row cells][/#macro]`, ['1 condition user.admin', '2 function row']],
    ['web/b.ftlh', `<#if orders?size == 0>none</#if>\n<#elseif status == "OPEN">`, ['2 condition status == "OPEN"']],
    ['web/a.ftlx', `<#if order.approved && level gte 3>`, ['1 condition order.approved && level gte 3']],
    ['web/b.ftlx', `<order>\${order.id}</order>`, []],
    ['mail/reminder.vm', `#macro( days $n )$n days#end
#if( $order.age > 14 && !$order.paid )overdue#elseif( $order.status == "NEW" )new#end
#foreach( $o in $orders )$o.id#end
## #if( $user.role == "manager" )
#* #if( $user.admin ) *#`, ['1 function days', '2 condition $order.age > 14 && !$order.paid', '2 condition $order.status == "NEW"']],
    ['mail/b.vm', `Hello $name, #if($message)$message#end`, []],
    ['web/a.vtl', `#{if}($util.isAdmin($user))x#end`, ['1 condition $util.isAdmin($user)']],
    ['web/b.vtl', `<form action="$link.setURI('/approve')"><input name="id"></form>`, ["1 form $link.setURI('/approve') [id]"]],
    ['views/orders/show.html.erb', `<%= form_with url: approve_order_path(@order), method: :post do |f| %>
  <%= f.text_field :comment %>
<% end %>
<% if can? :approve, @order %>
<% end %>
<% unless current_user.admin? %><% end %>
<%= link_to 'Refund', refund_path if @order.total > 500 %>
<% if @orders.any? %><% end %>
<%# if current_user.owner? %>`,
      ['1 form approve_order_path [comment]', '4 condition can? :approve, @order', '6 condition unless current_user.admin?', '7 condition @order.total > 500']],
    ['views/a.html.erb', `<%= form_for @user do |f| %>\n<%= f.select :role, roles %>\n<%- if @user.status == 'locked' -%>`, ['1 form @user [role]', "3 condition @user.status == 'locked'"]],
    ['views/order.ejs', `<% if (user.role === 'manager') { %>\n<form action="/approve"><textarea name="note"></textarea></form>\n<% } %>\n<% if (orders.length > 0) { %><% } %>`, ["1 condition user.role === 'manager'", '2 form /approve [note]']],
    ['views/b.ejs', `<%- include('head') %><%= title %>`, []],
    ['views/a.haml', `%h1 Orders
= form_tag approve_path do
  = text_field_tag :comment
- if current_user.can_approve?(@order)
  %button Approve
- unless @order.total < 100
-# if user.admin?`, ['2 form approve_path', '4 condition current_user.can_approve?(@order)', '6 condition unless @order.total < 100']],
    ['views/b.haml', `%form{ action: "/orders", method: "get" }\n  %input{ name: "text" }\n- if @orders.any?`, ['1 form /orders [text]']],
    ['views/a.slim', `form action="/approve" method="post"\n  input name="note"\n- if user.role == 'manager'\n/ if user.admin?`, ['1 form /approve [note]', "3 condition user.role == 'manager'"]],
    ['views/b.slim', `h1 Orders\n- @orders.each do |o|\n  p = o.id`, []],
    ['views/a.pug', `mixin badge(text)
form(action="/approve", method="post")
  input(name="note")
if user.role === 'manager'
  button Approve
else if order.total > 500
unless user.admin
//- if user.owner`, ['1 function badge', '2 form /approve [note]', "4 condition user.role === 'manager'", '6 condition order.total > 500', '7 condition unless user.admin']],
    ['views/b.pug', `each o in orders\n  p= o.id\nif orders.length\n  p some`, []],
    ['views/order.hbs', `{{#if user.isManager}}<button>Approve</button>{{/if}}
{{#ifEquals role "manager"}}x{{/ifEquals}}
{{#if orders}}some{{/if}}
{{#each orders}}{{id}}{{/each}}
{{#*inline "row"}}{{/inline}}
{{!-- {{#if user.isAdmin}} --}}
{{#unless order.locked}}<form action="{{url '/approve'}}"><input name="note"></form>{{/unless}}`,
      ['1 condition user.isManager', '2 condition ifEquals role "manager"', '5 function row', '7 condition unless order.locked', '7 form /approve [note]']],
    ['views/b.hbs', `{{> header}}<p>{{title}}</p>`, []],
    ['views/a.handlebars', `{{#if (gt total 500)}}x{{else if (eq status "OPEN")}}y{{/if}}`, ['1 condition (gt total 500)', '1 condition (eq status "OPEN")']],
    ['views/b.handlebars', `{{#with order}}{{id}}{{/with}}`, []],
    ['views/a.mustache', `{{#canApprove}}<button>Approve</button>{{/canApprove}}\n{{^isAdmin}}no{{/isAdmin}}\n{{#orders}}{{id}}{{/orders}}`, ['1 condition canApprove', '2 condition unless isAdmin']],
    ['views/b.mustache', `<form action="{{baseUrl}}/orders"><input name="text"></form>`, ['1 form /orders [text]']],
    ['order.html.twig', `{{ form_start(form, {'action': path('orders_approve')}) }}
{% macro row(o) %}{% endmacro %}
{% if is_granted('ROLE_MANAGER') and order.total > 500 %}{% elseif order.status == 'OPEN' %}{% endif %}
{% if orders is not empty %}{% endif %}
{# {% if user.admin %} #}`,
      ['1 form orders_approve', '2 function row', "3 condition is_granted('ROLE_MANAGER') and order.total > 500", "3 condition order.status == 'OPEN'"]],
    ['b.twig', `{% extends 'base.twig' %}{% for o in orders %}{{ o.id }}{% if loop.first %}{% endif %}{% endfor %}`, []],
    ['shop/cart.liquid', `{% if cart.total_price > 50000 %}free{% endif %}
{%- unless customer.tags contains 'wholesale' -%}x{%- endunless -%}
{% comment %}{% if customer.admin %}{% endcomment %}
<form action="/cart" method="post"><input name="note"></form>`,
      ['1 condition cart.total_price > 50000', "2 condition unless customer.tags contains 'wholesale'", '4 form /cart [note]']],
    ['shop/b.liquid', `{% if forloop.last %}{% endif %}{% if product.title != blank %}{% endif %}`, []],
    ['a.html.j2', `{% if user.is_authenticated and user.role == "manager" %}{% elif amount >= 500 %}{% endif %}`, ['1 condition user.is_authenticated and user.role == "manager"', '1 condition amount >= 500']],
    ['nginx.conf.j2', `{% for host in hosts %}server {{ host }};{% endfor %}`, []],
    ['a.jinja', `{% macro input(name) %}{% endmacro %}`, ['1 function input']],
    ['b.jinja', `{{ title }}`, []],
    ['a.jinja2', `{% if perms.orders.can_approve %}x{% endif %}`, ['1 condition perms.orders.can_approve']],
    ['b.jinja2', `{% if messages %}x{% endif %}`, []],
    ['a.njk', `{% if data.status == "rejected" %}x{% endif %}`, ['1 condition data.status == "rejected"']],
    ['b.njk', `{% block content %}{% endblock %}`, []],
    ['orders/show.blade.php', `@can('approve', $order)
<form method="POST" action="{{ route('orders.approve', $order) }}"><input name="note"></form>
@endcan
@if($order->total > 500 && $order->status === 'open')
@endif
@if(count($orders) > 0)
@endif
@role('manager') x @endrole
{{-- @if($user->isAdmin()) --}}
@guest sign in @endguest
<?php
function money($cents) {`,
      ["1 condition can 'approve', $order", '2 form orders.approve [note]', "4 condition $order->total > 500 && $order->status === 'open'", "8 condition role 'manager'", '10 condition guest', '12 function money']],
    ['b.blade.php', `@extends('layout')\n@section('body')\n<p>me@if.test {{ $title }}</p>\n@endsection`, []],
    ['orders/approve.cfm', `<cfif session.role EQ "manager" AND order.total GT 500>
  <cfform action="approve.cfm" name="approve"><cfinput name="note"></cfform>
<cfelseif isUserInRole("clerk")>
</cfif>
<cfif orders.recordCount EQ 0>none</cfif>
<!--- <cfif session.role EQ "admin"> --->`,
      ['1 condition session.role EQ "manager" AND order.total GT 500', '2 form approve.cfm [note]', '3 condition isUserInRole("clerk")']],
    ['b.cfm', `<cfoutput>#title#</cfoutput>`, []],
    ['orders.cfc', `<cfcomponent>\n<cffunction name="approve" access="public">\n</cffunction>\n</cfcomponent>`, ['2 function approve']],
    ['shipping.cfc', `component {\n  public numeric function rateFor(required numeric weight) {\n    if (weight > 30) {}\n  }\n  private function tidy() {}\n}`, ['2 function rateFor', '5 function tidy']],
    // Salesforce's pages (CIX-7)
    ['pages/Approve.page', `<apex:page controller="ApproveController">
<!-- <apex:outputPanel rendered="{!$Permission.Old}"/> -->
<apex:form id="approval">
  <apex:inputField value="{!order.Discount__c}" rendered="{!order.Discount__c > 0.1 && $Permission.See_Rebate}"/>
  <apex:commandButton action="{!approve}" value="Approve" disabled="{!NOT(canApprove)}"/>
</apex:form>
</apex:page>`,
      ['3 form approval [approve]', '4 condition order.Discount__c > 0.1 && $Permission.See_Rebate', '5 condition disabled when NOT(canApprove)']],
    ['components/Total.component', `<apex:component><apex:outputText value="{!total}" rendered="{!NOT(ISBLANK(total))}"/></apex:component>`, []],
    ['aura/Order/Order.cmp', `<aura:component>
  <aura:method name="refresh"/>
  <aura:if isTrue="{!v.isManager}"><lightning:button onclick="{!c.approve}"/></aura:if>
  <aura:if isTrue="{!v.hasMessage}">text</aura:if>
</aura:component>`,
      ['2 function refresh', '3 condition v.isManager']],
    ['aura/Shop/Shop.app', `<aura:application extends="force:slds"><c:order/></aura:application>`, []],
  ]

  for (const [path, text, symbols] of FILES) {
    it(path, () => {
      expect(hasSymbolRules(path)).toBe(true)
      expect(read(path, text)).toEqual(symbols)
    })
  }

  it('names every language of the reader', () => {
    expect(TEMPLATE_LANGUAGES.length).toBe(20)
  })
})

describe('which conditions are rules', () => {
  const RULES = [
    "hasRole('MANAGER')", 'user.isManager', 'canApprove', 'order.total > 500', "status == 'DRAFT'", 'order.status eq Status.CLOSED', 'daysLeft lt 14',
    'not user.admin', '!order.editable', 'empty orders and user.role == 1', "'VIP' == customer.level", 'cart.items.size() > 10', 'user.age >= 18',
    'order.total &gt; 500', 'is_granted("ROLE_MANAGER")', 'attempts gte maxAttempts', '#order.expired', "user.country != 'DE'", 'ist.genehmigt == "ja, von der Leitung"',
  ]
  const DISPLAY = [
    'not empty orders', 'orders', 'orders.size() > 0', 'orders|length == 0', 'loop.first', 'loop.index == 1', 'status.index % 2 == 0', 'row.index % 2 == 1', "tab == 'orders'",
    "lang == 'en'", "param.sort == 'name'", 'order != null', 'order.note == ""', 'showHeader == true', 'order.paid', "mode eq 'edit'", 'message', '', '   ', '=== ', '@orders.any?',
    // half of a word is no word
    'canvas != null', 'grantedly', 'roleplay',
  ]
  it.each(RULES)('%s is a rule', condition => expect(isRule(condition)).toBe(true))
  it.each(DISPLAY)('%s is a question of the display', condition => expect(isRule(condition)).toBe(false))

  it('a page without a rule makes one symbol for each form and nothing else', () => {
    const page = `<%@ include file="header.jspf" %>
<h1>Orders</h1>
<c:if test="\${not empty message}"><p>\${message}</p></c:if>
<form action="/search"><input name="text"><input name="from"><input type="hidden" name="_csrf"></form>
<c:forEach items="\${orders}" var="o" varStatus="s"><tr class="\${s.index % 2 == 0 ? 'even' : 'odd'}"><td>\${o.id}</td></tr></c:forEach>
<form action="#"><input name="nowhere"></form>
<form id="export"><select name="format"></select></form>
<input name="alone">`
    expect(read('list.jsp', page)).toEqual(['4 form /search [text from]', '7 form export [format]'])
  })

  it('a condition keeps its text on one line, without marks and cut at 120 characters', () => {
    expect(read('a.jsp', '<c:if test="${order.total &gt; 500\n   &amp;&amp; user.role == \'x\'}">')).toEqual(["1 condition order.total > 500 && user.role == 'x'"])
    const long = extractSymbols('a.jsp', [`<c:if test="\${user.role == '${'x'.repeat(300)}'}">`])
    expect(long[0]!.name.length).toBe(120)
    // over 500 characters it is no condition a person would ask for
    expect(read('a.jsp', `<c:if test="\${user.role == '${'x'.repeat(600)}'}">`)).toEqual([])
  })

  it('other scripts, emoji and lines that end as on Windows', () => {
    expect(read('a.jsp', '<c:if test="${注文.状態 == \'承認待ち 🙂\'}">\r\n<form action="/注文/承認">\r\n<input name="理由">\r\n</form>')).toEqual(["1 condition 注文.状態 == '承認待ち 🙂'", '2 form /注文/承認 [理由]'])
  })
})

describe('forms', () => {
  const formOf = (action: string, path = 'a.jsp') => extractSymbols(path, [`<form action="${action}">`]).map(s => s.name)
  it('is named by its address without what the page puts in front of it', () => {
    expect(formOf('${pageContext.request.contextPath}/orders/approve')).toEqual(['/orders/approve'])
    expect(formOf('<%= request.getContextPath() %>/orders/${id}/approve?x=1')).toEqual(['/orders/{id}/approve?x=1'])
    expect(formOf('${url}')).toEqual(['url'])
    expect(formOf("{% url 'approve' order.id %}", 'a.jinja')).toEqual(['approve'])
    for (const nothing of ['', '#', '/', '?', 'javascript:void(0)', '${contextPath}']) expect(formOf(nothing)).toEqual([])
  })
  it('keeps at most 40 field names, each once', () => {
    const fields = Array.from({ length: 60 }, (_, i) => `<input name="f${i % 50}">`).join('')
    expect(extractSymbols('a.jsp', [`<form action="/x">${fields}</form>`])[0]!.fields).toHaveLength(40)
  })
})

describe('.vm files', () => {
  it('a template has a directive or a reference', () => {
    for (const line of ['#set($a = 1)', '#if($x)', '#foreach( $o in $list )', 'Hello $name', '${order.total}', '$!{maybe}', '#parse("head.vm")', '#macro(row $o)']) expect([line, isVelocity([line])]).toEqual([line, true])
  })
  it('code of a stack machine, settings and prices are none', () => {
    expect(isVelocity(['// adds', 'push constant 0', 'if-goto END', '# if this fails', 'costs $5 or US$ 12', '#define SIZE', '#if DEBUG', '#end', 'memory = 512'])).toBe(false)
    expect(isVelocity([])).toBe(false)
  })
})

describe('inputs that could take long', () => {
  const SIZE = 200_000
  const fill = (part: string) => part.repeat(Math.ceil(SIZE / part.length))
  const PARTS = [
    '<', '<%', '<%!', '<form action="', '<form action="<c:url ', '<c:if test="${', '<#if ', '<#if (', '[#macro ', '<@a.authorize ', '#if(', '#if((', '#{if}(', '{%', '{% if ', '{{#', '{{#if ', '{{ form_start(a, ',
    '@if(', '@can', '{{--', '<!--', '<tag>', '<name>', '<name> ', '<function>', '<% if (', '<% if ( ( ', '- if ', 'form(action="', '%form{ a: ', '<cfif ', '- form_with url: ', ' if a if ', 'function ', 'a a a a ',
    '<a x="', "<a x='", '<h:x rendered="#{', '"', "'", '(', '{', '\\',
  ]
  const PATHS = ['a.jsp', 'a.tld', 'a.xhtml', 'a.ftl', 'a.vm', 'a.erb', 'a.ejs', 'a.haml', 'a.pug', 'a.hbs', 'a.twig', 'a.blade.php', 'a.cfm']
  it('reads 200 KB of each part, on one line and on many, in every language', () => {
    let slowest = 0
    let what = ''
    for (const path of PATHS) for (const part of PARTS) for (const text of [fill(part), fill(`${part}\n`)]) {
      const from = performance.now()
      extractSymbols(path, text.split('\n'))
      const took = performance.now() - from
      if (took > slowest) [slowest, what] = [took, `${path} ${JSON.stringify(part)} ${text.includes('\n') ? 'lines' : 'one line'}`]
    }
    // about 200 ms on a slow machine; what grows with the square of the size takes many seconds
    if (slowest > 1_500) throw new Error(`${what} took ${Math.round(slowest)} ms`)
  }, 120_000)
})
