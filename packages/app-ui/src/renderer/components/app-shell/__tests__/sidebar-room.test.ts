import { expect, test } from 'bun:test'
import { sidebarIsVisible, sidebarRoom, type SidebarRoom, type SidebarRoomNews } from '../sidebar-room'

const after = (kept: boolean, ...news: SidebarRoomNews[]): [visible: boolean, kept: boolean] => {
  const room = news.reduce(sidebarRoom, { kept, makesRoom: false, hasChosen: false } as SidebarRoom)
  return [sidebarIsVisible(room), room.kept]
}
const beside = (isTight: boolean) => ({ isBeside: true, isTight })
const alone = { isBeside: false, isTight: false }
const toggle = { choice: (isVisible: boolean) => !isVisible }

test('the sidebar makes room for what stands beside the app, and comes back after it', () => {
  expect(after(true, alone)).toEqual([true, true])
  expect(after(true, { isBeside: false, isTight: true }), 'a small window alone changes nothing').toEqual([true, true])
  expect(after(true, beside(false))).toEqual([true, true])
  expect(after(true, beside(false), beside(true)), 'what the person chose is kept').toEqual([false, true])
  expect(after(true, beside(true), alone)).toEqual([true, true])
  expect(after(false, beside(true), alone)).toEqual([false, false])
})

test('somebody who opens or closes it meanwhile decides', () => {
  expect(after(true, beside(true), toggle)).toEqual([true, true])
  expect(after(true, beside(true), toggle, beside(false), beside(true)), 'and is not asked again').toEqual([true, true])
  expect(after(true, beside(true), toggle, toggle, alone)).toEqual([false, false])
  expect(after(true, beside(true), toggle, alone, beside(true)), 'the next time it makes room again').toEqual([false, true])
  expect(after(true, toggle)).toEqual([false, false])
  expect(after(false, { choice: true })).toEqual([true, true])
})
