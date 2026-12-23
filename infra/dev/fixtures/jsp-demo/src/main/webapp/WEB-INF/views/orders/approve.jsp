<%@ page contentType="text/html;charset=UTF-8" %>
<%@ taglib prefix="c" uri="http://java.sun.com/jsp/jstl/core" %>
<%@ taglib prefix="sec" uri="http://www.springframework.org/security/tags" %>
<%@ taglib prefix="desk" uri="http://orderdesk.test/tags" %>
<%@ include file="../parts/header.jspf" %>
<%!
  String shortName(String person) {
    return person == null ? "" : person.split("@")[0];
  }
%>
<h1>Order ${order.id}</h1>
<dl>
  <dt>Asked for by</dt>
  <dd><c:out value="${order.requestedBy}"/></dd>
  <dt>Total</dt>
  <dd><desk:amount value="${order.total}"/></dd>
</dl>
<sec:authorize access="hasRole('MANAGER')">
  <form action="<c:url value="/orders/${order.id}/approve"/>" method="post">
    <input type="hidden" name="_csrf" value="${_csrf.token}">
    <label for="comment">Comment</label>
    <textarea id="comment" name="comment"></textarea>
    <c:if test="${order.total > 5000}">
      <p>An order of more than 5000 needs the name of a second manager.</p>
      <input type="text" name="secondManager" required>
    </c:if>
    <button type="submit">Approve</button>
  </form>
</sec:authorize>
<sec:authorize access="!hasRole('MANAGER')">
  <p>Only managers can approve an order.</p>
</sec:authorize>
