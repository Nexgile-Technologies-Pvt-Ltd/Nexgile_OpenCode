/** Browser fixture of ../board-drop.browser.test.ts: a card and four columns, as the boards of Specs use them. */
import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { DndContext, DragOverlay, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core'
import { BoardPointerSensor } from '../../components/board-pointer'

const COLUMNS = ['a', 'b', 'c', 'd']

function Card() {
  const { setNodeRef, listeners, attributes } = useDraggable({ id: 'card' })
  return <div ref={setNodeRef} {...listeners} {...attributes} data-card="" style={{ width: 80, height: 40, background: '#ddd' }}>Card</div>
}
function Column({ id, children }: { id: string; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id })
  return <div ref={setNodeRef} data-column={id} style={{ width: 150, height: 300, border: '1px solid' }}>{children}</div>
}
function Board() {
  const [at, setAt] = useState('a')
  const [drops, setDrops] = useState<string[]>([])
  const [isDragged, setDragged] = useState(false)
  const sensors = useSensors(useSensor(BoardPointerSensor, { activationConstraint: { distance: 5 } }))
  const end = (over: string) => {
    setDragged(false)
    setDrops((now) => [...now, over])
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={() => setDragged(true)}
      onDragCancel={() => end('canceled')}
      onDragEnd={({ over }) => {
        end(String(over?.id ?? 'nowhere'))
        if (over) setAt(String(over.id))
      }}
    >
      <div style={{ display: 'flex' }} data-drops={drops.join(' ')} data-dragged={isDragged}>
        {COLUMNS.map((id) => <Column key={id} id={id}>{at === id && <Card />}</Column>)}
      </div>
      <DragOverlay dropAnimation={null}>{isDragged ? <div style={{ width: 80, height: 40 }}>Card</div> : null}</DragOverlay>
    </DndContext>
  )
}

createRoot(document.getElementById('root')!).render(<Board />)
