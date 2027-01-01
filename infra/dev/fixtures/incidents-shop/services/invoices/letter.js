import { print } from '../../packages/money/index.js'

export const letter = (order, total) => ['Fabrikam Shop, Dock Road 4', `Invoice for order ${order.id}`, `Total: ${print(total)} EUR`].join('\n')
