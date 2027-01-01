import { all } from '../src/store.ts'

const states = Map.groupBy(all(), (p) => p.state)
for (const [state, parcels] of states) console.log(state, parcels.length)
