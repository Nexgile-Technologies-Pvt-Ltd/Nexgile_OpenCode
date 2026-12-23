export interface Customer {
  id: number
  name: string
  phone: string
  bikes: string[]
}

export const customers: Customer[] = [
  { id: 1, name: 'Ada Sample', phone: '+00 100 0001', bikes: ['Red city bike'] },
  { id: 2, name: 'Bo Example', phone: '+00 100 0002', bikes: ['Cargo bike', 'Blue road bike'] },
  { id: 3, name: 'Cleo Madeup', phone: '+00 100 0003', bikes: ['Folding bike'] },
  { id: 4, name: 'Dov Invented', phone: '+00 100 0004', bikes: ['Tandem'] },
  { id: 5, name: 'Esi Nobody', phone: '+00 100 0005', bikes: ['Child bike'] },
]
