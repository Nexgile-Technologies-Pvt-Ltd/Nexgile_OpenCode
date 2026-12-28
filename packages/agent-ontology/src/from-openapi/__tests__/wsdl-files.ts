/** WSDL files as programs of several kinds write them, with made-up services. */

/** A file with one binding. The prefix `t` stands for the namespace of the service. */
export interface MadeUp {
  /** What stands in `<xs:schema>`. */
  types: string
  /** `elementFormDefault` of the types. */
  form?: 'qualified' | 'unqualified'
  /** The names of the operations. Each takes the element of its name, and gives the one with "Response" behind it. */
  operations?: readonly string[]
  version?: '1.1' | '1.2'
  address?: string
  /** More at the top, and inside of the binding. */
  more?: string
  binding?: string
  /** Of the operation, by its name. */
  words?: Readonly<Record<string, string>>
}

export const SPACE = 'http://stock.example/2011'
export function wsdlOf({ types, form = 'qualified', operations = ['GetStock'], version = '1.1', address = 'https://stock.example/services/stock', more = '', binding = '', words = {} }: MadeUp): string {
  const soap = version === '1.1' ? 'http://schemas.xmlsoap.org/wsdl/soap/' : 'http://schemas.xmlsoap.org/wsdl/soap12/'
  const each = (write: (name: string) => string) => operations.map(write).join('\n')
  return `<?xml version="1.0" encoding="utf-8"?>
<w:definitions name="Stock" targetNamespace="${SPACE}" xmlns:w="http://schemas.xmlsoap.org/wsdl/" xmlns:s="${soap}" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:t="${SPACE}">
<w:types><xs:schema targetNamespace="${SPACE}" elementFormDefault="${form}">${types}</xs:schema></w:types>
${more}
${each((name) => `<w:message name="${name}In"><w:part name="parameters" element="t:${name}"/></w:message><w:message name="${name}Out"><w:part name="parameters" element="t:${name}Response"/></w:message>`)}
<w:portType name="StockPort">${each((name) => `<w:operation name="${name}">${words[name] === undefined ? '' : `<w:documentation>${words[name]}</w:documentation>`}<w:input message="t:${name}In"/><w:output message="t:${name}Out"/></w:operation>`)}</w:portType>
<w:binding name="StockBinding" type="t:StockPort">${binding}<s:binding style="document" transport="http://schemas.xmlsoap.org/soap/http"/>
${each((name) => `<w:operation name="${name}"><s:operation soapAction="${SPACE}/${name}"/><w:input><s:body use="literal"/></w:input><w:output><s:body use="literal"/></w:output></w:operation>`)}</w:binding>
<w:service name="StockService"><w:port name="StockPort" binding="t:StockBinding"><s:address location="${address}"/></w:port></w:service>
</w:definitions>`
}
/** An element of the schema that is a group of these. */
export const asks = (name: string, inside: string): string => `<xs:element name="${name}"><xs:complexType><xs:sequence>${inside}</xs:sequence></xs:complexType></xs:element>`
/** The usual way: an operation takes these fields, and gives those. */
export const takes = (name: string, sent: string, given = '<xs:element name="Ok" type="xs:boolean"/>'): string => asks(name, sent) + asks(`${name}Response`, given)

/** As the web services of ASP.NET write it: the same service in both versions of SOAP and over plain HTTP, and every element may be missing. */
export const ORDERS_ASMX = `<?xml version="1.0" encoding="utf-8"?>
<wsdl:definitions xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:http="http://schemas.xmlsoap.org/wsdl/http/" xmlns:mime="http://schemas.xmlsoap.org/wsdl/mime/" xmlns:tns="http://orders.example/webservices" xmlns:s="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://schemas.xmlsoap.org/wsdl/soap12/" xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/" targetNamespace="http://orders.example/webservices">
  <wsdl:documentation xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/">Orders of the shop.</wsdl:documentation>
  <wsdl:types>
    <s:schema elementFormDefault="qualified" targetNamespace="http://orders.example/webservices">
      <s:element name="GetOrder"><s:complexType><s:sequence><s:element minOccurs="1" maxOccurs="1" name="orderNumber" type="s:int"/></s:sequence></s:complexType></s:element>
      <s:element name="GetOrderResponse"><s:complexType><s:sequence><s:element minOccurs="0" maxOccurs="1" name="GetOrderResult" type="tns:Order"/></s:sequence></s:complexType></s:element>
      <s:complexType name="Order">
        <s:sequence>
          <s:element minOccurs="1" maxOccurs="1" name="OrderNumber" type="s:int"/>
          <s:element minOccurs="0" maxOccurs="1" name="CustomerEmail" type="s:string"/>
          <s:element minOccurs="1" maxOccurs="1" name="Placed" type="s:dateTime"/>
          <s:element minOccurs="1" maxOccurs="1" name="Shipped" nillable="true" type="s:dateTime"/>
          <s:element minOccurs="1" maxOccurs="1" name="Total" type="s:decimal"/>
          <s:element minOccurs="0" maxOccurs="1" name="Currency" type="s:string"/>
          <s:element minOccurs="1" maxOccurs="1" name="Status" type="tns:OrderStatus"/>
          <s:element minOccurs="0" maxOccurs="1" name="Lines" type="tns:ArrayOfLine"/>
        </s:sequence>
      </s:complexType>
      <s:simpleType name="OrderStatus"><s:restriction base="s:string"><s:enumeration value="Open"/><s:enumeration value="Shipped"/><s:enumeration value="Cancelled"/></s:restriction></s:simpleType>
      <s:complexType name="ArrayOfLine"><s:sequence><s:element minOccurs="0" maxOccurs="unbounded" name="Line" nillable="true" type="tns:Line"/></s:sequence></s:complexType>
      <s:complexType name="Line"><s:sequence><s:element minOccurs="0" maxOccurs="1" name="Article" type="s:string"/><s:element minOccurs="1" maxOccurs="1" name="Pieces" type="s:int"/></s:sequence></s:complexType>
      <s:element name="PlaceOrder"><s:complexType><s:sequence><s:element minOccurs="0" maxOccurs="1" name="order" type="tns:NewOrder"/></s:sequence></s:complexType></s:element>
      <s:complexType name="NewOrder"><s:sequence><s:element minOccurs="0" maxOccurs="1" name="CustomerEmail" type="s:string"/><s:element minOccurs="0" maxOccurs="1" name="Lines" type="tns:ArrayOfLine"/><s:element minOccurs="1" maxOccurs="1" name="Express" type="s:boolean"/></s:sequence></s:complexType>
      <s:element name="PlaceOrderResponse"><s:complexType><s:sequence><s:element minOccurs="1" maxOccurs="1" name="PlaceOrderResult" type="s:int"/></s:sequence></s:complexType></s:element>
      <s:element name="CancelOrder"><s:complexType><s:sequence><s:element minOccurs="1" maxOccurs="1" name="orderNumber" type="s:int"/></s:sequence></s:complexType></s:element>
      <s:element name="CancelOrderResponse"><s:complexType/></s:element>
    </s:schema>
  </wsdl:types>
  ${['GetOrder', 'PlaceOrder', 'CancelOrder'].map((name) => `<wsdl:message name="${name}SoapIn"><wsdl:part name="parameters" element="tns:${name}"/></wsdl:message><wsdl:message name="${name}SoapOut"><wsdl:part name="parameters" element="tns:${name}Response"/></wsdl:message>`).join('\n  ')}
  <wsdl:message name="GetOrderHttpGetIn"><wsdl:part name="orderNumber" type="s:string"/></wsdl:message>
  <wsdl:portType name="OrdersSoap">${['GetOrder', 'PlaceOrder', 'CancelOrder'].map((name) => `<wsdl:operation name="${name}"><wsdl:input message="tns:${name}SoapIn"/><wsdl:output message="tns:${name}SoapOut"/></wsdl:operation>`).join('')}</wsdl:portType>
  <wsdl:portType name="OrdersHttpGet"><wsdl:operation name="GetOrder"><wsdl:input message="tns:GetOrderHttpGetIn"/></wsdl:operation></wsdl:portType>
  ${['soap', 'soap12'].map((soap) => `<wsdl:binding name="Orders${soap}" type="tns:OrdersSoap"><${soap}:binding transport="http://schemas.xmlsoap.org/soap/http"/>${['GetOrder', 'PlaceOrder', 'CancelOrder'].map((name) => `<wsdl:operation name="${name}"><${soap}:operation soapAction="http://orders.example/webservices/${name}" style="document"/><wsdl:input><${soap}:body use="literal"/></wsdl:input><wsdl:output><${soap}:body use="literal"/></wsdl:output></wsdl:operation>`).join('')}</wsdl:binding>`).join('\n  ')}
  <wsdl:binding name="OrdersHttpGet" type="tns:OrdersHttpGet"><http:binding verb="GET"/></wsdl:binding>
  <wsdl:service name="Orders">
    <wsdl:port name="OrdersSoap" binding="tns:Orderssoap"><soap:address location="https://orders.example/ws/orders.asmx"/></wsdl:port>
    <wsdl:port name="OrdersSoap12" binding="tns:Orderssoap12"><soap12:address location="https://orders.example/ws/orders.asmx"/></wsdl:port>
    <wsdl:port name="OrdersHttpGet" binding="tns:OrdersHttpGet"><http:address location="https://orders.example/ws/orders.asmx"/></wsdl:port>
  </wsdl:service>
</wsdl:definitions>`

/** As WCF writes it in one file: what is sent lies in one namespace, and the types in it lie in another. The binding wants WS-Addressing and a name with a password. */
export const CLAIMS_WCF = `<?xml version="1.0" encoding="utf-8"?>
<wsdl:definitions name="ClaimService" targetNamespace="http://tempuri.org/" xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/" xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd" xmlns:soap12="http://schemas.xmlsoap.org/wsdl/soap12/" xmlns:tns="http://tempuri.org/" xmlns:wsp="http://schemas.xmlsoap.org/ws/2004/09/policy" xmlns:wsam="http://www.w3.org/2007/05/addressing/metadata" xmlns:xsd="http://www.w3.org/2001/XMLSchema">
  <wsp:Policy wsu:Id="WSHttpBinding_policy"><wsp:ExactlyOne><wsp:All>
    <sp:TransportBinding xmlns:sp="http://schemas.xmlsoap.org/ws/2005/07/securitypolicy"><wsp:Policy><sp:TransportToken><wsp:Policy><sp:HttpsToken RequireClientCertificate="true"/></wsp:Policy></sp:TransportToken></wsp:Policy></sp:TransportBinding>
    <sp:SignedSupportingTokens xmlns:sp="http://schemas.xmlsoap.org/ws/2005/07/securitypolicy"><wsp:Policy><sp:UsernameToken/></wsp:Policy></sp:SignedSupportingTokens>
    <wsam:Addressing/>
  </wsp:All></wsp:ExactlyOne></wsp:Policy>
  <wsdl:types>
    <xs:schema elementFormDefault="qualified" targetNamespace="http://tempuri.org/" xmlns:xs="http://www.w3.org/2001/XMLSchema">
      <xs:import namespace="http://schemas.datacontract.org/2004/07/Claims"/>
      <xs:element name="UpdateClaim"><xs:complexType><xs:sequence><xs:element minOccurs="0" name="claimId" type="xs:string"/><xs:element minOccurs="0" name="change" nillable="true" type="q1:ClaimChange" xmlns:q1="http://schemas.datacontract.org/2004/07/Claims"/></xs:sequence></xs:complexType></xs:element>
      <xs:element name="UpdateClaimResponse"><xs:complexType><xs:sequence><xs:element minOccurs="0" name="UpdateClaimResult" nillable="true" type="q2:Claim" xmlns:q2="http://schemas.datacontract.org/2004/07/Claims"/></xs:sequence></xs:complexType></xs:element>
    </xs:schema>
    <xs:schema elementFormDefault="qualified" targetNamespace="http://schemas.datacontract.org/2004/07/Claims" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:tns="http://schemas.datacontract.org/2004/07/Claims">
      <xs:complexType name="ClaimChange"><xs:sequence><xs:element minOccurs="0" name="Amount" type="xs:decimal"/><xs:element minOccurs="0" name="Notes" nillable="true" type="tns:ArrayOfNote"/></xs:sequence></xs:complexType>
      <xs:complexType name="ArrayOfNote"><xs:sequence><xs:element minOccurs="0" maxOccurs="unbounded" name="Note" nillable="true" type="tns:Note"/></xs:sequence></xs:complexType>
      <xs:complexType name="Note"><xs:sequence><xs:element minOccurs="0" name="Text" nillable="true" type="xs:string"/></xs:sequence></xs:complexType>
      <xs:complexType name="Claim"><xs:complexContent><xs:extension base="tns:ClaimChange"><xs:sequence><xs:element name="Id" type="xs:string"/><xs:element minOccurs="0" name="Parent" nillable="true" type="tns:Claim"/></xs:sequence></xs:extension></xs:complexContent></xs:complexType>
    </xs:schema>
  </wsdl:types>
  <wsdl:message name="IClaims_UpdateClaim_InputMessage"><wsdl:part name="parameters" element="tns:UpdateClaim"/></wsdl:message>
  <wsdl:message name="IClaims_UpdateClaim_OutputMessage"><wsdl:part name="parameters" element="tns:UpdateClaimResponse"/></wsdl:message>
  <wsdl:portType name="IClaims"><wsdl:operation name="UpdateClaim"><wsdl:input message="tns:IClaims_UpdateClaim_InputMessage"/><wsdl:output message="tns:IClaims_UpdateClaim_OutputMessage"/></wsdl:operation></wsdl:portType>
  <wsdl:binding name="WSHttpBinding_IClaims" type="tns:IClaims"><wsp:PolicyReference URI="#WSHttpBinding_policy"/><soap12:binding transport="http://schemas.xmlsoap.org/soap/http"/>
    <wsdl:operation name="UpdateClaim"><soap12:operation soapAction="http://tempuri.org/IClaims/UpdateClaim" style="document"/><wsdl:input><soap12:body use="literal"/></wsdl:input><wsdl:output><soap12:body use="literal"/></wsdl:output></wsdl:operation>
  </wsdl:binding>
  <wsdl:service name="ClaimService"><wsdl:port name="WSHttpBinding_IClaims" binding="tns:WSHttpBinding_IClaims"><soap12:address location="https://claims.example/ClaimService.svc"/></wsdl:port></wsdl:service>
</wsdl:definitions>`

/** The old way with parts instead of elements, in both forms. The second one writes the type of each value into the message. */
export const rates = (use: 'literal' | 'encoded'): string => `<definitions name="Rates" targetNamespace="urn:rates" xmlns="http://schemas.xmlsoap.org/wsdl/" xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:tns="urn:rates" xmlns:xsd="http://www.w3.org/2001/XMLSchema">
  <types><xsd:schema targetNamespace="urn:rates"><xsd:complexType name="Rate"><xsd:sequence><xsd:element name="code" type="xsd:string"/><xsd:element name="value" type="xsd:double"/></xsd:sequence></xsd:complexType></xsd:schema></types>
  <message name="getRateRequest"><part name="from" type="xsd:string"/><part name="to" type="xsd:string"/></message>
  <message name="getRateResponse"><part name="return" type="tns:Rate"/></message>
  <portType name="RatesPort"><operation name="getRate"><input message="tns:getRateRequest"/><output message="tns:getRateResponse"/></operation></portType>
  <binding name="RatesBinding" type="tns:RatesPort"><soap:binding style="rpc" transport="http://schemas.xmlsoap.org/soap/http"/>
    <operation name="getRate"><soap:operation soapAction=""/><input><soap:body use="${use}" namespace="urn:rates-calls"/></input><output><soap:body use="${use}" namespace="urn:rates-calls"/></output></operation>
  </binding>
  <service name="RatesService"><port name="RatesPort" binding="tns:RatesBinding"><soap:address location="http://rates.example:8000/sap/bc/srt/rates?sap-client=100&amp;x=%20"/></port></service>
</definitions>`
