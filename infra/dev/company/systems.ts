/** The five systems of Lumina Lamps. */
export type SystemName = 'crm' | 'erp' | 'support' | 'warehouse' | 'salesforce'
export const SYSTEMS: readonly SystemName[] = ['crm', 'erp', 'support', 'warehouse', 'salesforce']
/** The schema of each system. In one database they can lie beside each other. */
export const SCHEMAS: Readonly<Record<SystemName, string>> = { crm: 'crm', erp: 'dbo', support: 'support', warehouse: 'LOGISTICS', salesforce: 'salesforce' }
