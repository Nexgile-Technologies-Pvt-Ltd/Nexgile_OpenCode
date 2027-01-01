// The settings (a boundary): their keys load with them, and those of the list that they show
import { list } from './list.js'

export const area = ['web.settings.area', 'web.title', ...list.map(({ textKey }) => textKey)]
