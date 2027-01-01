/**
 * The records of the made-up SAP S/4HANA (`../sap.ts`): the services with their sets, the fields of each with what it holds, and what lies below what.
 * The names, the lengths and the keys are those of SAP's own descriptions (https://api.sap.com/products/SAPS4HANACloud/apis/ODATA). Only fields that
 * somebody here fills or asks for are there, so a question for any other one is refused.
 */

/** A field of a service that a company has made for itself, with what SAP writes about it into the description. */
export interface OwnField {
  type: 'Edm.String' | 'Edm.Guid' | 'Edm.Int32' | 'Edm.Int64' | 'Edm.Decimal' | 'Edm.Double' | 'Edm.Boolean' | 'Edm.DateTime' | 'Edm.DateTimeOffset' | 'Edm.Date' | 'Edm.Time' | 'Edm.TimeOfDay'
  length?: number
  precision?: number
  scale?: number
  label?: string
  /** `UpperCase`: SAP looks for the capitals of what is asked for. `NonNegative`: zeros in front say nothing. */
  format?: 'Date' | 'UpperCase' | 'NonNegative'
  unit?: string
  words?: string
  nullable?: boolean
  filterable?: boolean
  sortable?: boolean
  only?: 'single-value' | 'multi-value'
  /** A question without a condition on it is refused. */
  needed?: boolean
}
/** A text of at most so many signs, a day, a moment, an amount with the places of its currency, a number with three places, or yes and no. */
export type Kind = number | 'day' | 'time' | 'amount' | 'number' | 'yes' | OwnField
export interface Table {
  service: string
  /** What people call it. */
  label?: string
  /** A field that holds the key of a record of another set. */
  refs?: Readonly<Record<string, { set: string; to: string }>>
  /** It adds up by itself (`$apply`), which only version 4 has. */
  sums?: boolean
  /** It counts, or not. */
  counts?: boolean
  /** So many rows at once. */
  page?: number
  keys: readonly string[]
  fields: Readonly<Record<string, Kind>>
  /** What lies below it or beside it: its set, and the fields that both have. */
  links?: Readonly<Record<string, { set: string; by: readonly string[]; one?: true }>>
  /** Whether a change has to name the version that it rests on. */
  hasVersion?: true
}

const [PARTNERS, OLDER, ORDERS, GOODS, STOCK, INVOICES, SALES, BILLING] = [
  'API_BUSINESS_PARTNER', 'API_PURCHASEORDER_PROCESS_SRV', 'API_PURCHASEORDER_2', 'API_MATERIAL_DOCUMENT_SRV', 'API_MATERIAL_STOCK_SRV', 'API_SUPPLIERINVOICE_PROCESS_SRV', 'API_SALES_ORDER_SRV', 'API_BILLING_DOCUMENT_SRV',
] as const
/** Where each service lies. The orders of version 4 have a path of their own. */
export const SERVICES: Readonly<Record<string, string>> = {
  ...Object.fromEntries([PARTNERS, OLDER, GOODS, STOCK, INVOICES, SALES, BILLING].map(name => [name, `/sap/opu/odata/sap/${name}`])),
  [ORDERS]: '/sap/opu/odata4/sap/api_purchaseorder_2/srvd_a2x/sap/purchaseorder/0001',
}
export const isNew = (service: string): boolean => service === ORDERS

const ORDER = {
  PurchaseOrder: 10, CompanyCode: 4, PurchaseOrderType: 4, PurchasingDocumentDeletionCode: 1, CreatedByUser: 12, CreationDate: 'day', LastChangeDateTime: 'time', Supplier: 10, PaymentTerms: 4, PurchasingOrganization: 4, PurchasingGroup: 3, PurchaseOrderDate: 'day', DocumentCurrency: 5, ReleaseIsNotCompleted: 'yes',
} as const
const ORDER_ITEM = {
  PurchaseOrder: 10, PurchaseOrderItem: 5, PurchasingDocumentDeletionCode: 1, PurchaseOrderItemText: 40, Plant: 4, StorageLocation: 4, SupplierMaterialNumber: 35, OrderQuantity: 'number', PurchaseOrderQuantityUnit: 3, OrderPriceUnit: 3, DocumentCurrency: 5, NetPriceAmount: 'amount', NetPriceQuantity: 'number', TaxCode: 2,
  IsCompletelyDelivered: 'yes', IsFinallyInvoiced: 'yes', GoodsReceiptIsExpected: 'yes', InvoiceIsGoodsReceiptBased: 'yes', Material: 40,
} as const

export const TABLES: Readonly<Record<string, Table>> = {
  A_BusinessPartner: {
    service: PARTNERS, keys: ['BusinessPartner'], hasVersion: true,
    fields: { BusinessPartner: 10, Customer: 10, Supplier: 10, BusinessPartnerCategory: 1, BusinessPartnerFullName: 81, CreatedByUser: 12, CreationDate: 'day', FirstName: 40, LastChangeDate: 'day', LastName: 40, OrganizationBPName1: 40, SearchTerm1: 20, BusinessPartnerIsBlocked: 'yes' },
    links: { to_BusinessPartnerAddress: { set: 'A_BusinessPartnerAddress', by: ['BusinessPartner'] }, to_BusinessPartnerTax: { set: 'A_BusinessPartnerTaxNumber', by: ['BusinessPartner'] }, to_BusinessPartnerBank: { set: 'A_BusinessPartnerBank', by: ['BusinessPartner'] } },
  },
  A_BusinessPartnerAddress: {
    service: PARTNERS, keys: ['BusinessPartner', 'AddressID'], hasVersion: true,
    fields: { BusinessPartner: 10, AddressID: 10, CityName: 40, Country: 3, HouseNumber: 10, Person: 10, PostalCode: 10, Region: 3, StreetName: 60 },
    links: { to_EmailAddress: { set: 'A_AddressEmailAddress', by: ['AddressID'] }, to_PhoneNumber: { set: 'A_AddressPhoneNumber', by: ['AddressID'] } },
  },
  A_AddressEmailAddress: { service: PARTNERS, keys: ['AddressID', 'Person', 'OrdinalNumber'], fields: { AddressID: 10, Person: 10, OrdinalNumber: 3, EmailAddress: 241 } },
  A_AddressPhoneNumber: { service: PARTNERS, keys: ['AddressID', 'Person', 'OrdinalNumber'], fields: { AddressID: 10, Person: 10, OrdinalNumber: 3, PhoneNumber: 30, InternationalPhoneNumber: 30 } },
  A_BusinessPartnerTaxNumber: { service: PARTNERS, keys: ['BusinessPartner', 'BPTaxType'], fields: { BusinessPartner: 10, BPTaxType: 4, BPTaxNumber: 20 } },
  A_BusinessPartnerBank: { service: PARTNERS, keys: ['BusinessPartner', 'BankIdentification'], fields: { BusinessPartner: 10, BankIdentification: 4, BankCountryKey: 3, BankName: 60, BankNumber: 15, BankAccountHolderName: 60, IBAN: 34, BankAccount: 18, CityName: 35 } },

  A_PurchaseOrder: { service: OLDER, keys: ['PurchaseOrder'], fields: ORDER, links: { to_PurchaseOrderItem: { set: 'A_PurchaseOrderItem', by: ['PurchaseOrder'] } } },
  A_PurchaseOrderItem: { service: OLDER, keys: ['PurchaseOrder', 'PurchaseOrderItem'], fields: ORDER_ITEM },
  // the same records with the names of the new service
  PurchaseOrder: { service: ORDERS, keys: ['PurchaseOrder'], fields: ORDER, links: { _PurchaseOrderItem: { set: 'PurchaseOrderItem', by: ['PurchaseOrder'] } } },
  PurchaseOrderItem: { service: ORDERS, keys: ['PurchaseOrder', 'PurchaseOrderItem'], fields: ORDER_ITEM },

  A_MaterialDocumentHeader: {
    service: GOODS, keys: ['MaterialDocumentYear', 'MaterialDocument'],
    fields: { MaterialDocumentYear: 4, MaterialDocument: 10, DocumentDate: 'day', PostingDate: 'day', CreationDate: 'day', CreatedByUser: 12, MaterialDocumentHeaderText: 25, ReferenceDocument: 16, GoodsMovementCode: 2 },
    links: { to_MaterialDocumentItem: { set: 'A_MaterialDocumentItem', by: ['MaterialDocumentYear', 'MaterialDocument'] } },
  },
  A_MaterialDocumentItem: {
    service: GOODS, keys: ['MaterialDocumentYear', 'MaterialDocument', 'MaterialDocumentItem'],
    fields: {
      MaterialDocumentYear: 4, MaterialDocument: 10, MaterialDocumentItem: 4, Material: 40, Plant: 4, StorageLocation: 4, Batch: 10, GoodsMovementType: 3, InventoryStockType: 2, Supplier: 10, Customer: 10, PurchaseOrder: 10, PurchaseOrderItem: 5, GoodsMovementRefDocType: 1, EntryUnit: 3, QuantityInEntryUnit: 'number',
      IsCompletelyDelivered: 'yes', MaterialDocumentItemText: 50, GoodsMovementIsCancelled: 'yes', ReversedMaterialDocumentYear: 4, ReversedMaterialDocument: 10,
    },
    links: { to_MaterialDocumentHeader: { set: 'A_MaterialDocumentHeader', by: ['MaterialDocumentYear', 'MaterialDocument'], one: true } },
  },
  A_MatlStkInAcctMod: {
    service: STOCK, keys: ['Material', 'Plant', 'StorageLocation', 'Batch', 'Supplier', 'Customer', 'WBSElementInternalID', 'SDDocument', 'SDDocumentItem', 'InventorySpecialStockType', 'InventoryStockType'],
    fields: { Material: 40, Plant: 4, StorageLocation: 4, Batch: 10, Supplier: 10, Customer: 10, WBSElementInternalID: 24, SDDocument: 10, SDDocumentItem: 6, InventorySpecialStockType: 1, InventoryStockType: 2, MaterialBaseUnit: 3, MatlWrhsStkQtyInMatlBaseUnit: 'number' },
  },

  A_SupplierInvoice: {
    service: INVOICES, keys: ['SupplierInvoice', 'FiscalYear'], hasVersion: true,
    fields: {
      SupplierInvoice: 10, FiscalYear: 4, CompanyCode: 4, DocumentDate: 'day', PostingDate: 'day', SupplierInvoiceIDByInvcgParty: 16, InvoicingParty: 10, DocumentCurrency: 5, InvoiceGrossAmount: 'amount', DocumentHeaderText: 25, PaymentTerms: 4, DueCalculationBaseDate: 'day', PaymentBlockingReason: 1, SupplierInvoiceStatus: 1,
      PaymentReference: 30, TaxIsCalculatedAutomatically: 'yes', SupplierInvoiceIsCreditMemo: 1, ReverseDocument: 10, ReverseDocumentFiscalYear: 4, IsReversal: 'yes', IsReversed: 'yes',
    },
    links: { to_SuplrInvcItemPurOrdRef: { set: 'A_SuplrInvcItemPurOrdRef', by: ['SupplierInvoice', 'FiscalYear'] }, to_SupplierInvoiceItemGLAcct: { set: 'A_SupplierInvoiceItemGLAcct', by: ['SupplierInvoice', 'FiscalYear'] }, to_SupplierInvoiceTax: { set: 'A_SupplierInvoiceTax', by: ['SupplierInvoice', 'FiscalYear'] } },
  },
  A_SuplrInvcItemPurOrdRef: {
    service: INVOICES, keys: ['SupplierInvoice', 'FiscalYear', 'SupplierInvoiceItem'],
    fields: { SupplierInvoice: 10, FiscalYear: 4, SupplierInvoiceItem: 6, PurchaseOrder: 10, PurchaseOrderItem: 5, Plant: 4, TaxCode: 2, DocumentCurrency: 5, SupplierInvoiceItemAmount: 'amount', PurchaseOrderQuantityUnit: 3, QuantityInPurchaseOrderUnit: 'number', SupplierInvoiceItemText: 50 },
  },
  A_SupplierInvoiceItemGLAcct: {
    service: INVOICES, keys: ['SupplierInvoice', 'FiscalYear', 'SupplierInvoiceItem'],
    fields: { SupplierInvoice: 10, FiscalYear: 4, SupplierInvoiceItem: 4, CompanyCode: 4, CostCenter: 10, ProfitCenter: 10, GLAccount: 10, DocumentCurrency: 5, SupplierInvoiceItemAmount: 'amount', TaxCode: 2, DebitCreditCode: 1, SupplierInvoiceItemText: 50 },
  },
  A_SupplierInvoiceTax: { service: INVOICES, keys: ['SupplierInvoice', 'FiscalYear', 'TaxCode', 'SupplierInvoiceTaxCounter'], fields: { SupplierInvoice: 10, FiscalYear: 4, TaxCode: 2, SupplierInvoiceTaxCounter: 6, DocumentCurrency: 5, TaxAmount: 'amount' } },

  A_SalesOrder: {
    service: SALES, keys: ['SalesOrder'], hasVersion: true,
    fields: {
      SalesOrder: 10, SalesOrderType: 4, SalesOrganization: 4, DistributionChannel: 2, OrganizationDivision: 2, SoldToParty: 10, CreationDate: 'day', CreatedByUser: 12, SenderBusinessSystemName: 60, ExternalDocumentID: 40, LastChangeDateTime: 'time', PurchaseOrderByCustomer: 35, SalesOrderDate: 'day', TotalNetAmount: 'amount', OverallDeliveryStatus: 1,
      TransactionCurrency: 5, RequestedDeliveryDate: 'day', HeaderBillingBlockReason: 2, DeliveryBlockReason: 2, OverallSDProcessStatus: 1,
    },
    links: { to_Item: { set: 'A_SalesOrderItem', by: ['SalesOrder'] } },
  },
  A_SalesOrderItem: {
    service: SALES, keys: ['SalesOrder', 'SalesOrderItem'],
    fields: { SalesOrder: 10, SalesOrderItem: 6, SalesOrderItemText: 40, Material: 40, MaterialByCustomer: 35, RequestedQuantity: 'number', RequestedQuantityUnit: 3, ConfdDelivQtyInOrderQtyUnit: 'number', TransactionCurrency: 5, NetAmount: 'amount', ProductionPlant: 4, SalesDocumentRjcnReason: 2, DeliveryStatus: 1 },
  },

  A_BillingDocument: {
    service: BILLING, keys: ['BillingDocument'],
    fields: {
      BillingDocument: 10, BillingDocumentType: 4, CreationDate: 'day', SalesOrganization: 4, BillingDocumentDate: 'day', BillingDocumentIsCancelled: 'yes', CancelledBillingDocument: 10, TotalNetAmount: 'amount', TransactionCurrency: 5, TaxAmount: 'amount', TotalGrossAmount: 'amount', PayerParty: 10, CustomerPaymentTerms: 4, CompanyCode: 4, SoldToParty: 10,
      PurchaseOrderByCustomer: 35, InvoiceClearingStatus: 1,
    },
    links: { to_Item: { set: 'A_BillingDocumentItem', by: ['BillingDocument'] } },
  },
  A_BillingDocumentItem: {
    service: BILLING, keys: ['BillingDocument', 'BillingDocumentItem'],
    fields: { BillingDocument: 10, BillingDocumentItem: 6, Material: 40, BillingDocumentItemText: 40, BillingQuantity: 'number', BillingQuantityUnit: 3, NetAmount: 'amount', TransactionCurrency: 5, GrossAmount: 'amount', TaxAmount: 'amount', SalesDocument: 10, SalesDocumentItem: 6 },
  },
}

/** The set in which the rows really lie: both services for orders show the same ones. */
export const keptIn = (set: string): string => ({ PurchaseOrder: 'A_PurchaseOrder', PurchaseOrderItem: 'A_PurchaseOrderItem' })[set] ?? set

export type Value = string | boolean | null
/** Amounts and numbers are texts, days `2027-03-31`, moments as ISO texts. A field that nobody has filled is not in it. */
export type Row = Record<string, Value>

// ── What the company has ─────────────────────────────────────────────────────────────────

const PLACES: Readonly<Record<string, number>> = { JPY: 0, KWD: 3 }
export const CURRENCIES = ['EUR', 'USD', 'JPY', 'KWD']
export const placesOf = (currency: string): number => PLACES[currency] ?? 2
export const MATERIALS: Readonly<Record<string, { text: string; unit: string; price: string; currency: string }>> = {
  TG11: { text: 'Trading good, regular', unit: 'PC', price: '17.80', currency: 'EUR' },
  // eighteen digits: who takes it for a number looks for another one
  '000000000000004711': { text: 'Kölnisch Wasser 100 ml', unit: 'PC', price: '24.50', currency: 'EUR' },
  4711: { text: 'Spare part', unit: 'PC', price: '3.00', currency: 'EUR' },
}
export const TAXES: Readonly<Record<string, number>> = { V0: 0, V1: 19, V2: 7 }

export const START: Readonly<Record<string, readonly Row[]>> = {
  A_BusinessPartner: [
    { BusinessPartner: '17300001', Supplier: '17300001', Customer: '', BusinessPartnerCategory: '2', BusinessPartnerFullName: 'Kern Maschinenbau GmbH', OrganizationBPName1: 'Kern Maschinenbau GmbH', SearchTerm1: 'KERN', BusinessPartnerIsBlocked: false, CreationDate: '2026-01-12', LastChangeDate: '2027-02-01', CreatedByUser: 'JANA' },
    { BusinessPartner: '17300002', Supplier: '17300002', Customer: '', BusinessPartnerCategory: '2', BusinessPartnerFullName: 'Kanda Denki K.K.', OrganizationBPName1: 'Kanda Denki K.K.', SearchTerm1: 'KANDA', BusinessPartnerIsBlocked: false, CreationDate: '2026-03-02', LastChangeDate: '00000000', CreatedByUser: 'JANA' },
    { BusinessPartner: '17300003', Supplier: '17300003', Customer: '', BusinessPartnerCategory: '2', BusinessPartnerFullName: "Al-Salam O'Hara Trading W.L.L.", OrganizationBPName1: "Al-Salam O'Hara Trading W.L.L.", SearchTerm1: 'ALSALAM', BusinessPartnerIsBlocked: true, CreationDate: '2026-03-02', LastChangeDate: null, CreatedByUser: 'JANA' },
    { BusinessPartner: '17100001', Supplier: '', Customer: '17100001', BusinessPartnerCategory: '2', BusinessPartnerFullName: 'Muster Handels AG', OrganizationBPName1: 'Muster Handels AG', SearchTerm1: 'MUSTER', BusinessPartnerIsBlocked: false, CreationDate: '2026-02-20', LastChangeDate: '2027-03-15', CreatedByUser: 'JANA' },
    { BusinessPartner: '9980000001', Supplier: '', Customer: '17100002', BusinessPartnerCategory: '1', BusinessPartnerFullName: 'Kim Kunde', FirstName: 'Kim', LastName: 'Kunde', SearchTerm1: 'KUNDE', BusinessPartnerIsBlocked: false, CreationDate: '2027-01-05', LastChangeDate: null, CreatedByUser: 'JANA' },
  ],
  A_BusinessPartnerAddress: [
    { BusinessPartner: '17300001', AddressID: '26001', StreetName: 'Werkstraße', HouseNumber: '12', PostalCode: '69190', CityName: 'Walldorf', Region: 'BW', Country: 'DE', Person: '' },
    { BusinessPartner: '17300002', AddressID: '26002', StreetName: 'Sotokanda', HouseNumber: '3-1', PostalCode: '101-0021', CityName: 'Tokyo', Region: '13', Country: 'JP', Person: '' },
    { BusinessPartner: '17100001', AddressID: '26004', StreetName: 'Musterweg', HouseNumber: '1', PostalCode: '50667', CityName: 'Köln', Region: 'NW', Country: 'DE', Person: '' },
    { BusinessPartner: '9980000001', AddressID: '26005', StreetName: 'Am Ring', HouseNumber: '7', PostalCode: '10115', CityName: 'Berlin', Region: 'BE', Country: 'DE', Person: '26105' },
  ],
  A_AddressEmailAddress: [
    { AddressID: '26001', Person: '', OrdinalNumber: '1', EmailAddress: 'rechnung@kern.test' },
    { AddressID: '26001', Person: '', OrdinalNumber: '2', EmailAddress: 'einkauf@kern.test' },
    { AddressID: '26005', Person: '26105', OrdinalNumber: '1', EmailAddress: 'kim@kunde.test' },
  ],
  A_AddressPhoneNumber: [{ AddressID: '26001', Person: '', OrdinalNumber: '1', PhoneNumber: '6227 555010', InternationalPhoneNumber: '+496227555010' }],
  A_BusinessPartnerTaxNumber: [{ BusinessPartner: '17300001', BPTaxType: 'DE0', BPTaxNumber: 'DE123456789' }, { BusinessPartner: '17100001', BPTaxType: 'DE0', BPTaxNumber: 'DE987654321' }],
  A_BusinessPartnerBank: [{ BusinessPartner: '17300001', BankIdentification: '0001', BankCountryKey: 'DE', BankName: 'Musterbank', BankNumber: '37040044', BankAccountHolderName: 'Kern Maschinenbau GmbH', IBAN: 'DE89370400440532013000', BankAccount: '0532013000', CityName: 'Köln' }],

  A_PurchaseOrder: [
    { PurchaseOrder: '4500000001', PurchaseOrderType: 'NB', CompanyCode: '1010', Supplier: '17300001', PurchasingOrganization: '1010', PurchasingGroup: '001', PurchaseOrderDate: '2027-03-01', DocumentCurrency: 'EUR', PaymentTerms: '0002', PurchasingDocumentDeletionCode: '', ReleaseIsNotCompleted: false, CreationDate: '2027-03-01', LastChangeDateTime: '2027-03-01T08:30:00Z', CreatedByUser: 'JANA' },
    { PurchaseOrder: '4500000002', PurchaseOrderType: 'NB', CompanyCode: '1010', Supplier: '17300002', PurchasingOrganization: '1010', PurchasingGroup: '001', PurchaseOrderDate: '2027-03-05', DocumentCurrency: 'JPY', PaymentTerms: '', PurchasingDocumentDeletionCode: '', ReleaseIsNotCompleted: false, CreationDate: '2027-03-05', LastChangeDateTime: '2027-03-05T02:00:00Z', CreatedByUser: 'JANA' },
    { PurchaseOrder: '4500000003', PurchaseOrderType: 'NB', CompanyCode: '1010', Supplier: '17300003', PurchasingOrganization: '1010', PurchasingGroup: '002', PurchaseOrderDate: null, DocumentCurrency: 'KWD', PaymentTerms: '0001', PurchasingDocumentDeletionCode: 'L', ReleaseIsNotCompleted: true, CreationDate: '2027-03-06', LastChangeDateTime: '2027-03-06T10:15:00Z', CreatedByUser: 'JANA' },
  ],
  A_PurchaseOrderItem: [
    { PurchaseOrder: '4500000001', PurchaseOrderItem: '00010', PurchaseOrderItemText: 'Trading good, regular', Material: 'TG11', SupplierMaterialNumber: 'K-88', Plant: '1010', StorageLocation: '101A', OrderQuantity: '10', PurchaseOrderQuantityUnit: 'PC', NetPriceAmount: '12.50', NetPriceQuantity: '1', OrderPriceUnit: 'PC', DocumentCurrency: 'EUR', TaxCode: 'V1', IsCompletelyDelivered: false, IsFinallyInvoiced: false, GoodsReceiptIsExpected: true, InvoiceIsGoodsReceiptBased: true, PurchasingDocumentDeletionCode: '' },
    { PurchaseOrder: '4500000001', PurchaseOrderItem: '00020', PurchaseOrderItemText: 'Montage', Material: '', SupplierMaterialNumber: '', Plant: '1010', StorageLocation: '', OrderQuantity: '2.5', PurchaseOrderQuantityUnit: 'H', NetPriceAmount: '80.00', NetPriceQuantity: '1', OrderPriceUnit: 'H', DocumentCurrency: 'EUR', TaxCode: 'V1', IsCompletelyDelivered: false, IsFinallyInvoiced: false, GoodsReceiptIsExpected: false, InvoiceIsGoodsReceiptBased: false, PurchasingDocumentDeletionCode: '' },
    { PurchaseOrder: '4500000002', PurchaseOrderItem: '00010', PurchaseOrderItemText: 'Kölnisch Wasser 100 ml', Material: '000000000000004711', SupplierMaterialNumber: '', Plant: '1010', StorageLocation: '101A', OrderQuantity: '100', PurchaseOrderQuantityUnit: 'PC', NetPriceAmount: '1200', NetPriceQuantity: '10', OrderPriceUnit: 'PC', DocumentCurrency: 'JPY', TaxCode: 'V0', IsCompletelyDelivered: false, IsFinallyInvoiced: false, GoodsReceiptIsExpected: true, InvoiceIsGoodsReceiptBased: false, PurchasingDocumentDeletionCode: '' },
    { PurchaseOrder: '4500000003', PurchaseOrderItem: '00010', PurchaseOrderItemText: 'Spare part', Material: '4711', SupplierMaterialNumber: '', Plant: '1010', StorageLocation: '101A', OrderQuantity: '3', PurchaseOrderQuantityUnit: 'PC', NetPriceAmount: '45.125', NetPriceQuantity: '1', OrderPriceUnit: 'PC', DocumentCurrency: 'KWD', TaxCode: 'V0', IsCompletelyDelivered: false, IsFinallyInvoiced: false, GoodsReceiptIsExpected: true, InvoiceIsGoodsReceiptBased: false, PurchasingDocumentDeletionCode: 'L' },
  ],
  A_MatlStkInAcctMod: [
    ...([['TG11', '01', '42'], ['TG11', '07', '3'], ['000000000000004711', '01', '7'], ['4711', '01', '120.5']] as const).map(([Material, InventoryStockType, MatlWrhsStkQtyInMatlBaseUnit]) => ({ Material, Plant: '1010', StorageLocation: '101A', Batch: '', Supplier: '', Customer: '', WBSElementInternalID: '0', SDDocument: '', SDDocumentItem: '0', InventorySpecialStockType: '', InventoryStockType, MaterialBaseUnit: 'PC', MatlWrhsStkQtyInMatlBaseUnit })),
    { Material: 'TG11', Plant: '1010', StorageLocation: '101A', Batch: '', Supplier: '', Customer: '', WBSElementInternalID: '0', SDDocument: '1', SDDocumentItem: '10', InventorySpecialStockType: 'E', InventoryStockType: '01', MaterialBaseUnit: 'PC', MatlWrhsStkQtyInMatlBaseUnit: '5' },
  ],
  A_SupplierInvoice: [
    { SupplierInvoice: '5105600101', FiscalYear: '2027', CompanyCode: '1010', DocumentDate: '2027-02-10', PostingDate: '2027-02-12', SupplierInvoiceIDByInvcgParty: 'RE-2027-0042', InvoicingParty: '17300001', DocumentCurrency: 'EUR', InvoiceGrossAmount: '595.00', DocumentHeaderText: 'Wartung', PaymentTerms: '0002', DueCalculationBaseDate: '2027-02-10', PaymentBlockingReason: '', SupplierInvoiceStatus: '5', PaymentReference: '', TaxIsCalculatedAutomatically: false, SupplierInvoiceIsCreditMemo: '', ReverseDocument: '', ReverseDocumentFiscalYear: '0000', IsReversal: false, IsReversed: false },
  ],
  A_SupplierInvoiceItemGLAcct: [{ SupplierInvoice: '5105600101', FiscalYear: '2027', SupplierInvoiceItem: '0001', CompanyCode: '1010', GLAccount: '61003000', CostCenter: '10101301', ProfitCenter: 'YB110', DocumentCurrency: 'EUR', SupplierInvoiceItemAmount: '500.00', TaxCode: 'V1', DebitCreditCode: 'S', SupplierInvoiceItemText: 'Wartung Februar' }],
  A_SupplierInvoiceTax: [{ SupplierInvoice: '5105600101', FiscalYear: '2027', TaxCode: 'V1', SupplierInvoiceTaxCounter: '000001', DocumentCurrency: 'EUR', TaxAmount: '95.00' }],
  A_SalesOrder: [
    { SalesOrder: '1', SalesOrderType: 'OR', SalesOrganization: '1010', DistributionChannel: '10', OrganizationDivision: '00', SoldToParty: '17100001', PurchaseOrderByCustomer: 'B-2027-17', SalesOrderDate: '2027-03-10', RequestedDeliveryDate: '2027-03-20', TransactionCurrency: 'EUR', TotalNetAmount: '89.00', OverallSDProcessStatus: 'C', OverallDeliveryStatus: 'C', DeliveryBlockReason: '', HeaderBillingBlockReason: '', SenderBusinessSystemName: '', ExternalDocumentID: '', CreationDate: '2027-03-10', LastChangeDateTime: '2027-03-21T09:00:00Z', CreatedByUser: 'JANA' },
    { SalesOrder: '2', SalesOrderType: 'OR', SalesOrganization: '1010', DistributionChannel: '10', OrganizationDivision: '00', SoldToParty: '17100002', PurchaseOrderByCustomer: '', SalesOrderDate: '2027-03-25', RequestedDeliveryDate: null, TransactionCurrency: 'EUR', TotalNetAmount: '49.00', OverallSDProcessStatus: 'A', OverallDeliveryStatus: 'A', DeliveryBlockReason: '01', HeaderBillingBlockReason: '', SenderBusinessSystemName: '', ExternalDocumentID: '', CreationDate: '2027-03-25', LastChangeDateTime: '2027-03-25T12:00:00Z', CreatedByUser: 'JANA' },
  ],
  A_SalesOrderItem: [
    { SalesOrder: '1', SalesOrderItem: '10', SalesOrderItemText: 'Trading good, regular', Material: 'TG11', MaterialByCustomer: '', RequestedQuantity: '5', RequestedQuantityUnit: 'PC', ConfdDelivQtyInOrderQtyUnit: '5', TransactionCurrency: 'EUR', NetAmount: '89.00', ProductionPlant: '1010', SalesDocumentRjcnReason: '', DeliveryStatus: 'C' },
    { SalesOrder: '2', SalesOrderItem: '10', SalesOrderItemText: 'Kölnisch Wasser 100 ml', Material: '000000000000004711', MaterialByCustomer: 'KW-1', RequestedQuantity: '2', RequestedQuantityUnit: 'PC', ConfdDelivQtyInOrderQtyUnit: '0', TransactionCurrency: 'EUR', NetAmount: '49.00', ProductionPlant: '1010', SalesDocumentRjcnReason: '', DeliveryStatus: 'A' },
  ],
  A_BillingDocument: [
    { BillingDocument: '90000001', BillingDocumentType: 'F2', SalesOrganization: '1010', CompanyCode: '1010', SoldToParty: '17100001', PayerParty: '17100001', BillingDocumentDate: '2027-03-21', TransactionCurrency: 'EUR', TotalNetAmount: '89.00', TaxAmount: '16.91', TotalGrossAmount: '105.91', PurchaseOrderByCustomer: 'B-2027-17', CustomerPaymentTerms: '0001', BillingDocumentIsCancelled: false, CancelledBillingDocument: '', InvoiceClearingStatus: 'A', CreationDate: '2027-03-21' },
    { BillingDocument: '90000002', BillingDocumentType: 'F2', SalesOrganization: '1010', CompanyCode: '1010', SoldToParty: '17100002', PayerParty: '17100002', BillingDocumentDate: '2027-01-08', TransactionCurrency: 'JPY', TotalNetAmount: '5000', TaxAmount: '0', TotalGrossAmount: '5000', PurchaseOrderByCustomer: '', CustomerPaymentTerms: '0001', BillingDocumentIsCancelled: false, CancelledBillingDocument: '', InvoiceClearingStatus: 'C', CreationDate: '2027-01-08' },
  ],
  A_BillingDocumentItem: [
    { BillingDocument: '90000001', BillingDocumentItem: '10', BillingDocumentItemText: 'Trading good, regular', Material: 'TG11', BillingQuantity: '5', BillingQuantityUnit: 'PC', TransactionCurrency: 'EUR', NetAmount: '89.00', TaxAmount: '16.91', GrossAmount: '105.91', SalesDocument: '1', SalesDocumentItem: '10' },
    { BillingDocument: '90000002', BillingDocumentItem: '10', BillingDocumentItemText: 'Muster', Material: '', BillingQuantity: '1', BillingQuantityUnit: 'PC', TransactionCurrency: 'JPY', NetAmount: '5000', TaxAmount: '0', GrossAmount: '5000', SalesDocument: '', SalesDocumentItem: '0' },
  ],
}
