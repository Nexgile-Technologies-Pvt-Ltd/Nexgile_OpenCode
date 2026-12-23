<%@ tag pageEncoding="UTF-8" %>
<%@ attribute name="value" required="true" %>
<%@ taglib prefix="c" uri="http://java.sun.com/jsp/jstl/core" %>
<span class="status">
  <c:choose>
    <c:when test="${value == 'OPEN'}">Waits for approval</c:when>
    <c:when test="${value == 'APPROVED'}">Approved</c:when>
    <c:otherwise>${value}</c:otherwise>
  </c:choose>
</span>
