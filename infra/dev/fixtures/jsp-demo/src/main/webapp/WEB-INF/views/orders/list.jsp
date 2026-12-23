<%@ page contentType="text/html;charset=UTF-8" %>
<%@ taglib prefix="c" uri="http://java.sun.com/jsp/jstl/core" %>
<%@ taglib prefix="desk" uri="http://orderdesk.test/tags" %>
<%@ include file="../parts/header.jspf" %>
<h1>Orders</h1>
<form action="<c:url value="/orders"/>" method="get">
  <label for="text">Search</label>
  <input type="text" id="text" name="text" value="<c:out value="${param.text}"/>">
  <button type="submit">Find</button>
</form>
<c:if test="${empty orders}">
  <p>No order matches.</p>
</c:if>
<table>
  <c:forEach items="${orders}" var="order" varStatus="row">
    <tr class="${row.index % 2 == 0 ? 'even' : 'odd'}">
      <td><a href="<c:url value="/orders/${order.id}/approve"/>">${order.id}</a></td>
      <td><c:out value="${order.requestedBy}"/></td>
      <td><desk:amount value="${order.total}"/></td>
    </tr>
  </c:forEach>
</table>
