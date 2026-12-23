/**
 * Made-up loads, reports, programs of SAS and notebooks (CIX-10), beside those of the made-up freight company in
 * `infra/dev/fixtures/figures-demo`: the older formats, the parts that the company does not use, and damaged ones. The
 * passwords in them are invented.
 */

/** A package of SQL Server 2008: every property is an element, a component's class is a number, and so is a column. */
export const OLD_PACKAGE = `<?xml version="1.0"?><DTS:Executable xmlns:DTS="www.microsoft.com/SqlServer/Dts" DTS:ExecutableType="MSDTS.Package.2"><DTS:Property DTS:Name="PackageFormatVersion">3</DTS:Property><DTS:Property DTS:Name="VersionComments"></DTS:Property>
<DTS:ConnectionManager><DTS:Property DTS:Name="DelayValidation">0</DTS:Property><DTS:Property DTS:Name="ObjectName">Old shop</DTS:Property><DTS:Property DTS:Name="DTSID">{AAAA0001-0000-4000-8000-000000000001}</DTS:Property><DTS:Property DTS:Name="CreationName">OLEDB</DTS:Property><DTS:ObjectData><DTS:ConnectionManager><DTS:Property DTS:Name="Retain">0</DTS:Property><DTS:Property DTS:Name="ConnectionString">Data Source=OLDSQL;User ID=sa;Password=Schnee-Mann-1;Initial Catalog=Orders;Provider=SQLOLEDB.1;</DTS:Property></DTS:ConnectionManager></DTS:ObjectData></DTS:ConnectionManager>
<DTS:Variable><DTS:Property DTS:Name="Expression">"select * from dbo.Orders where Kind = 'K'"</DTS:Property><DTS:Property DTS:Name="Namespace">User</DTS:Property><DTS:Property DTS:Name="ObjectName">Query</DTS:Property><DTS:Property DTS:Name="DTSID">{AAAA0001-0000-4000-8000-000000000009}</DTS:Property><DTS:VariableValue DTS:DataType="8">select OrderId, Net, Kind from dbo.Orders where Kind = 'K'</DTS:VariableValue></DTS:Variable>
<DTS:Executable DTS:ExecutableType="STOCK:SEQUENCE"><DTS:Property DTS:Name="ObjectName">Orders</DTS:Property><DTS:Property DTS:Name="DTSID">{AAAA0001-0000-4000-8000-000000000002}</DTS:Property><DTS:Property DTS:Name="Disabled">0</DTS:Property>
<DTS:Executable DTS:ExecutableType="DTS.Pipeline.1"><DTS:Property DTS:Name="ObjectName">Copy orders</DTS:Property><DTS:Property DTS:Name="DTSID">{AAAA0001-0000-4000-8000-000000000003}</DTS:Property>
<DTS:ObjectData><pipeline id="0" name="pipelineXml" description="pipelineXml"><components>
<component id="1" name="Orders" componentClassID="{BCEFE59B-6819-47F7-A125-63753B33ABB7}" description="OLE DB Source" contactInfo="OLE DB Source;Microsoft Corporation"><properties><property id="2" name="OpenRowset" dataType="System.String"></property><property id="3" name="SqlCommandVariable">User::Query</property><property id="4" name="AccessMode">3</property></properties>
<connections><connection id="6" name="OleDbConnection" connectionManagerID="{AAAA0001-0000-4000-8000-000000000001}"/></connections>
<outputs><output id="11" name="OLE DB Source Output"><outputColumns><outputColumn id="12" name="Net" lineageId="12"/><outputColumn id="13" name="Kind" lineageId="13"/></outputColumns></output><output id="19" name="Error" isErrorOut="true"/></outputs></component>
<component id="20" name="With tax" componentClassID="{9CF90BF0-5BCC-4C63-B91D-1F322DC12C26}" description="Updates column values using expressions" contactInfo="Derived Column;Microsoft Corporation"><inputs><input id="21" name="In"><inputColumns><inputColumn id="25" name="" lineageId="12" usageType="readWrite"><properties><property id="26" name="Expression">#12 * 1.19</property><property id="27" name="FriendlyExpression">Net * 1.19</property></properties></inputColumn></inputColumns></input></inputs><outputs><output id="22" name="Out"/></outputs></component>
<component id="30" name="Sum" componentClassID="{5B201335-B360-485C-BB93-75C34E09B3D3}" description="Aggregates"  contactInfo="Aggregate;Microsoft Corporation"><inputs><input id="31" name="In"/></inputs><outputs><output id="32" name="Out"><outputColumns><outputColumn id="33" name="Total" lineageId="33"><properties><property name="AggregationColumnId">#12</property><property name="AggregationType">4</property></properties></outputColumn></outputColumns></output></outputs></component>
<component id="40" name="Totals" componentClassID="{5A0B62E8-D91D-49F5-94A5-7BE58DE508F0}" description="OLE DB Destination" contactInfo="OLE DB Destination;Microsoft"><properties><property name="OpenRowset">[dbo].[OrderTotal]</property><property name="AccessMode">0</property></properties><connections><connection id="46" name="OleDbConnection" connectionManagerID="{AAAA0001-0000-4000-8000-000000000001}"/></connections><inputs><input id="41" name="In"><inputColumns><inputColumn id="45" name="" lineageId="33"/></inputColumns></input></inputs></component>
</components><paths><path id="50" name="a" startId="11" endId="21"/><path id="51" name="b" startId="22" endId="31"/><path id="52" name="c" startId="32" endId="41"/></paths></pipeline></DTS:ObjectData></DTS:Executable>
<DTS:Executable DTS:ExecutableType="Microsoft.SqlServer.Dts.Tasks.ExecuteSQLTask.ExecuteSQLTask, Microsoft.SqlServer.SQLTask, Version=10.0.0.0, Culture=neutral"><DTS:Property DTS:Name="ObjectName">Tell</DTS:Property><DTS:Property DTS:Name="DTSID">{AAAA0001-0000-4000-8000-000000000004}</DTS:Property><DTS:Property DTS:Name="Disabled">-1</DTS:Property><DTS:ObjectData><SQLTask:SqlTaskData SQLTask:Connection="{AAAA0001-0000-4000-8000-000000000001}" SQLTask:SqlStatementSource="insert into dbo.LoadLog (At) values (getdate())&#xA;-- done" xmlns:SQLTask="www.microsoft.com/sqlserver/dts/tasks/sqltask"/></DTS:ObjectData></DTS:Executable>
<DTS:PrecedenceConstraint><DTS:Property DTS:Name="Value">1</DTS:Property><DTS:Property DTS:Name="EvalOp">2</DTS:Property><DTS:Property DTS:Name="Expression"></DTS:Property><DTS:Executable IDREF="{AAAA0001-0000-4000-8000-000000000003}" DTS:IsFrom="-1"/><DTS:Executable IDREF="{AAAA0001-0000-4000-8000-000000000004}" DTS:IsFrom="0"/></DTS:PrecedenceConstraint>
</DTS:Executable><DTS:Property DTS:Name="ObjectName">OldOrders</DTS:Property><DTS:Property DTS:Name="Description"></DTS:Property></DTS:Executable>
`

const component = (name: string, kind: string, inside: string, inputs = 1): string => `
<component refId="Package\\Rows\\${name}" componentClassID="Microsoft.${kind}" name="${name}">${inside.includes('<inputs>') || inputs === 0 ? '' : `<inputs><input refId="Package\\Rows\\${name}.Inputs[In]" name="In"/></inputs>`}${inside}</component>`
const out = (name: string, port = 'Out', inside = ''): string => `<output refId="Package\\Rows\\${name}.Outputs[${port}]" name="${port}"${inside.startsWith(' ') ? inside : `>${inside}`}</output>`
const column = (name: string, properties: Readonly<Record<string, string>> = {}, attributes = ''): string =>
  `<${attributes.includes('cachedName') ? 'inputColumn' : 'outputColumn name="' + name + '"'} ${attributes}><properties>${Object.entries(properties).map(([key, value]) => `<property name="${key}">${value}</property>`).join('')}</properties></${attributes.includes('cachedName') ? 'inputColumn' : 'outputColumn'}>`
const path = (from: string, to: string): string => `<path startId="Package\\Rows\\${from}]" endId="Package\\Rows\\${to}]"/>`
const properties = (of: Readonly<Record<string, string>>): string => `<properties>${Object.entries(of).map(([key, value]) => `<property name="${key}">${value}</property>`).join('')}</properties>`
const connection = (name: string): string => `<connections><connection connectionManagerID="Package.ConnectionManagers[${name}]" connectionManagerRefId="Package.ConnectionManagers[${name}]" name="c"/></connections>`

/** Every other kind of task and of step: loops, scripts, a lookup, a sort, a union, a command for each row. */
export const MANY_STEPS = `<?xml version="1.0"?>
<DTS:Executable xmlns:DTS="www.microsoft.com/SqlServer/Dts" DTS:refId="Package" DTS:ExecutableType="Microsoft.Package" DTS:ObjectName="Refunds">
<DTS:ConnectionManagers>
<DTS:ConnectionManager DTS:refId="Package.ConnectionManagers[Shop]" DTS:CreationName="OLEDB" DTS:ObjectName="Shop"><DTS:PropertyExpression DTS:Name="ConnectionString">"Data Source=" + @[User::Server] + ";Password=Nebel-Tau-4;"</DTS:PropertyExpression><DTS:ObjectData><DTS:ConnectionManager DTS:ConnectionString="Data Source=sql1;Initial Catalog=Shop;Password=&quot;Nebel;Tau-4&quot;;"/></DTS:ObjectData></DTS:ConnectionManager>
<DTS:ConnectionManager DTS:refId="Package.ConnectionManagers[Mail]" DTS:CreationName="SMTP" DTS:ObjectName="Mail"><DTS:ObjectData><SmtpConnectionManager ConnectionString="SmtpServer=mail.harbour.test;UseWindowsAuthentication=False;"/></DTS:ObjectData></DTS:ConnectionManager>
</DTS:ConnectionManagers>
<DTS:Variables><DTS:Variable DTS:Namespace="User" DTS:ObjectName="ApiToken"><DTS:VariableValue DTS:DataType="8">tok-en-4711</DTS:VariableValue></DTS:Variable><DTS:Variable DTS:Namespace="User" DTS:ObjectName="Target"><DTS:VariableValue DTS:DataType="8">dbo.RefundTotal</DTS:VariableValue></DTS:Variable></DTS:Variables>
<DTS:Executables>
<DTS:Executable DTS:refId="Package\\Files" DTS:ExecutableType="STOCK:FOREACHLOOP" DTS:CreationName="STOCK:FOREACHLOOP" DTS:ObjectName="Files">
<DTS:ForEachEnumerator DTS:CreationName="Microsoft.ForEachFileEnumerator"><DTS:ObjectData><ForEachFileEnumeratorProperties><FEFEProperty Folder="D:\\in\\refunds"/><FEFEProperty FileSpec="refund_*.csv"/></ForEachFileEnumeratorProperties></DTS:ObjectData></DTS:ForEachEnumerator>
<DTS:ForEachVariableMappings><DTS:ForEachVariableMapping DTS:VariableName="User::File" DTS:ValueIndex="0"/></DTS:ForEachVariableMappings>
<DTS:Executables>
<DTS:Executable DTS:refId="Package\\Files\\Check" DTS:ExecutableType="Microsoft.ScriptTask" DTS:CreationName="Microsoft.ScriptTask" DTS:ObjectName="Check"><DTS:ObjectData><ScriptProject Name="ST"><ProjectItem Name="ScriptMain.cs" Encoding="UTF8"><![CDATA[using System;
namespace ST
{
  /// <summary>
  public void Main()
  {
    // a file older than three days is not a refund of this week
    if (age > 3) Dts.TaskResult = (int)ScriptResults.Failure;
  }
}]]></ProjectItem><ProjectItem Name="Resources.resx"><![CDATA[not shown]]></ProjectItem></ScriptProject></DTS:ObjectData></DTS:Executable>
</DTS:Executables></DTS:Executable>
<DTS:Executable DTS:refId="Package\\Again" DTS:ExecutableType="STOCK:FORLOOP" DTS:CreationName="STOCK:FORLOOP" DTS:ObjectName="Again" DTS:InitExpression="@n = 1" DTS:EvalExpression="@n &lt; 4" DTS:AssignExpression="@n = @n + 1"/>
<DTS:Executable DTS:refId="Package\\Next" DTS:ExecutableType="Microsoft.ExecutePackageTask" DTS:CreationName="Microsoft.ExecutePackageTask" DTS:ObjectName="Next"><DTS:ObjectData><ExecutePackageTask><UseProjectReference>True</UseProjectReference><PackageName>LoadMonthlyFigures.dtsx</PackageName></ExecutePackageTask></DTS:ObjectData></DTS:Executable>
<DTS:Executable DTS:refId="Package\\Rows" DTS:ExecutableType="Microsoft.Pipeline" DTS:CreationName="Microsoft.Pipeline" DTS:ObjectName="Rows"><DTS:PropertyExpression DTS:Name="[Refunds].[SqlCommand]">"select * from dbo.Refund where Kind = " + @[User::Kind]</DTS:PropertyExpression><DTS:ObjectData><pipeline version="1"><components>${[
  component('Refunds', 'ManagedComponentHost', `${properties({ UserComponentTypeName: 'Microsoft.DataReaderSourceAdapter', TableOrViewName: '"dbo"."Refund"', AccessMode: '0' })}${connection('Shop')}<outputs>${out('Refunds')}</outputs>`, 0),
  component('Old refunds', 'OLEDBSource', `${properties({ SqlCommand: 'select Id, Amount from dbo.OldRefund', AccessMode: '2' })}${connection('Shop')}<outputs>${out('Old refunds')}</outputs>`, 0),
  component('Both', 'UnionAll', `<outputs>${out('Both')}</outputs>`),
  component('Customer', 'Lookup', `${properties({ SqlCommand: 'select * from [dbo].[Customer]', NoMatchBehavior: '1' })}<inputs><input refId="Package\\Rows\\Customer.Inputs[In]" name="In"><inputColumns>${column('', { JoinToReferenceColumn: 'Id' }, 'cachedName="CustomerId"')}</inputColumns></input></inputs><outputs>${out('Customer', 'Lookup Match Output', `<outputColumns>${column('Region', { CopyFromReferenceColumn: 'RegionName' })}${column('Kind', { CopyFromReferenceColumn: 'Kind' })}</outputColumns>`)}${out('Customer', 'Lookup No Match Output')}</outputs>`),
  component('Once', 'Sort', `${properties({ EliminateDuplicates: 'true' })}<inputs><input refId="Package\\Rows\\Once.Inputs[In]" name="In"><inputColumns>${column('', { NewSortKeyPosition: '2' }, 'cachedName="Region"')}${column('', { NewSortKeyPosition: '-1' }, 'cachedName="Amount"')}</inputColumns></input></inputs><outputs>${out('Once')}</outputs>`),
  component('Mark', 'OLEDBCommand', `${properties({ SqlCommand: 'update dbo.Refund set Done = 1 where Id = ?' })}<outputs>${out('Mark')}</outputs>`),
  component('How many', 'RowCount', `${properties({ VariableName: 'User::Rows' })}<outputs>${out('How many')}</outputs>`),
  component('Fee', 'ManagedComponentHost', `<properties><property name="UserComponentTypeName">Microsoft.ScriptComponentHost</property><property name="SourceCode" isArray="true"><arrayElements arrayElementCount="2"><arrayElement dataType="System.String"><![CDATA[\\main.cs]]></arrayElement><arrayElement dataType="System.String"><![CDATA[using System;
public override void Input0_ProcessInputRow(Input0Buffer Row)
{
  Row.Fee = Row.Amount < 20 ? 0 : 2.5m;
}]]></arrayElement></arrayElements></property></properties><outputs>${out('Fee')}</outputs>`),
  component('Special', 'SomebodysComponent', `${properties({ FilterExpression: 'Amount &gt; 7', Colour: 'red' })}<outputs>${out('Special')}</outputs>`),
  component('Totals', 'OLEDBDestination', `${properties({ OpenRowset: '', OpenRowsetVariable: 'User::Target', AccessMode: '4' })}${connection('Shop')}`),
].join('')}</components><paths>${[
  path('Refunds.Outputs[Out', 'Both.Inputs[In'), path('Old refunds.Outputs[Out', 'Both.Inputs[In'), path('Both.Outputs[Out', 'Customer.Inputs[In'), path('Customer.Outputs[Lookup Match Output', 'Once.Inputs[In'),
  path('Once.Outputs[Out', 'Mark.Inputs[In'), path('Mark.Outputs[Out', 'How many.Inputs[In'), path('How many.Outputs[Out', 'Fee.Inputs[In'), path('Fee.Outputs[Out', 'Special.Inputs[In'), path('Special.Outputs[Out', 'Totals.Inputs[In'),
].join('')}</paths></pipeline></DTS:ObjectData></DTS:Executable>
</DTS:Executables>
<DTS:PrecedenceConstraints><DTS:PrecedenceConstraint DTS:From="Package\\Files" DTS:To="Package\\Rows" DTS:Value="2"/><DTS:PrecedenceConstraint DTS:From="Package\\Rows" DTS:To="Package\\Again"/><DTS:PrecedenceConstraint DTS:From="Package\\Again" DTS:To="Package\\Next" DTS:EvalOp="1" DTS:Expression="@n == 4"/></DTS:PrecedenceConstraints>
<DTS:EventHandlers><DTS:EventHandler DTS:EventName="OnError" DTS:ObjectName="OnError"><DTS:Executables><DTS:Executable DTS:refId="Package.EventHandlers[OnError]\\Tell" DTS:ExecutableType="Microsoft.SendMailTask" DTS:CreationName="Microsoft.SendMailTask" DTS:ObjectName="Tell"><DTS:ObjectData><SendMailTask:SendMailTaskData SendMailTask:To="somebody@harbour.test" SendMailTask:Subject="Failed" xmlns:SendMailTask="www.microsoft.com/sqlserver/dts/tasks/sendmailtask"/></DTS:ObjectData></DTS:Executable></DTS:Executables></DTS:EventHandler></DTS:EventHandlers>
</DTS:Executable>
`

export const ENCRYPTED_PACKAGE = '<?xml version="1.0"?>\n<EncryptedData Id="Package" Type="http://www.w3.org/2001/04/xmlenc#Element" xmlns="http://www.w3.org/2001/04/xmlenc#"><CipherData><CipherValue>AQAAANCMnd8BFdER</CipherValue></CipherData></EncryptedData>\n'

/** A report of the web viewer, with a shared source, a stored list of values and two reports inside. */
export const OPEN_ORDERS_REPORT = `<?xml version="1.0"?>
<Report xmlns="http://schemas.microsoft.com/sqlserver/reporting/2008/01/reportdefinition">
  <DataSources><DataSource Name="Main"><DataSourceReference>/Shared/Warehouse</DataSourceReference></DataSource></DataSources>
  <DataSets>
    <DataSet Name="Orders">
      <SharedDataSet><SharedDataSetReference>OpenOrders</SharedDataSetReference></SharedDataSet>
      <Fields><Field Name="Net"><DataField>Net</DataField></Field><Field Name="Gross"><Value>=Fields!Net.Value * 1.19</Value></Field></Fields>
    </DataSet>
    <DataSet Name="Direct"><Query><DataSourceName>Main</DataSourceName><CommandType>TableDirect</CommandType><CommandText>dbo.Customer</CommandText></Query></DataSet>
  </DataSets>
  <Body><ReportItems>
    <Textbox Name="Title"><Value>Open orders</Value></Textbox>
    <Textbox Name="Page"><Value>=Globals!PageNumber</Value></Textbox>
    <Table Name="List"><Filters><Filter><FilterExpression>=Fields!Net.Value</FilterExpression><Operator>GreaterThan</Operator><FilterValues><FilterValue DataType="Integer">=Parameters!From.Value</FilterValue></FilterValues></Filter></Filters>
      <Details><TableRows><TableRow><TableCells><TableCell><ReportItems><Textbox Name="Late"><Value>=IIf(Fields!Days.Value &gt; 30, "late", "")</Value><Visibility><Hidden>=Not Parameters!ShowLate.Value</Hidden></Visibility></Textbox></ReportItems></TableCell></TableCells></TableRow></TableRows></Details></Table>
    <Subreport Name="Sub"><ReportName>Customer details</ReportName></Subreport>
  </ReportItems></Body>
  <ReportParameters><ReportParameter Name="From"><DataType>Integer</DataType><ValidValues><ParameterValues><ParameterValue><Value>100</Value></ParameterValue><ParameterValue><Value>500</Value></ParameterValue></ParameterValues></ValidValues><Hidden>true</Hidden></ReportParameter></ReportParameters>
</Report>
`

/** What people write into a program of SAS that a simple reader stumbles over. */
export const AWKWARD_SAS = `* the customer's payments; * don't stop here;
%* a macro's comment; /* data work.never; set work.nothing; run; */
data _null_;
  set work.a(read=geheim) end=last;
  where kind in ('a;b', "it's");
  file "/data/out/list.txt";
  put name;
run;
data work.typed;
  input name $ amount;
  datalines4;
data work.hidden; 12
set work.trap; 13
;;;;
data 'My table'n work.b(keep=x where=(x > (1 + 2)));
  update work.master work.changes;
  by id;
  select (kind);
    when ('A') fee = 0;
    otherwise fee = 2.5;
  end;
  data = 7;
proc sql;
  connect to oracle (user=scott orapw=tiger path='shop');
  select count(*) into :n from connection to oracle (select * from shop.refund where done = 0);
  insert into dwh.log select 'x;y' as a from work.b;
quit;
proc import datafile="/data/in/rates.xlsx" out=work.rates dbms=xlsx replace; run;
proc append base=dwh.all data=work.b; run;
`

/** The older format of a notebook, in R, with a query in a cell of its own. */
export const OLD_NOTEBOOK = `{
 "metadata": { "name": "Old one", "kernelspec": { "name": "ir", "language": "R" } },
 "nbformat": 3,
 "worksheets": [ { "cells": [
  { "cell_type": "heading", "level": 2, "source": "Refunds of a week" },
  { "cell_type": "code", "language": "python", "prompt_number": 1,
    "input": "refunds <- read.csv(\\"in/refunds.csv\\")\\nweekly <- function(x) sum(x)\\nwrite.csv(refunds, \\"out/weekly.csv\\")",
    "outputs": [ { "output_type": "pyout", "text": "Erika Beispielfrau 12.50" } ] },
  { "cell_type": "code", "input": [ "%%sql\\n", "select Region from dwh.MonthlyFigure\\n", "where FigureEur > 0" ], "outputs": [] }
 ] } ]
}
`
