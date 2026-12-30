/** Browser fixture of ../board-drop.browser.test.ts: a card and four columns, as the boards of Specs use them. */
import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { DndContext, DragOverlay, pointerWithin, useDraggable, useDroppable } from '@dnd-kit/core'
import { useBoardSensors } from '../../components/board-pointer'

const COLUMNS = ['a', 'b', 'c', 'd']
/** There the board scrolls, and a finger has to do both. */
const isNarrow = window.innerWidth <= 500

function Card() {
  const { setNodeRef, listeners, attributes } = useDraggable({ id: 'card' })
  // A link over the whole card, as on the board of the work items
  return (
    <div ref={setNodeRef} {...listeners} {...attributes} data-card="" style={{ position: 'relative', width: 80, height: 40, background: '#ddd', touchAction: 'manipulation' }}>
      <a href="#opened" draggable={false} style={{ position: 'absolute', inset: 0 }}>Card</a>
    </div>
  )
}
function Column({ id, children }: { id: string; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id })
  return <div ref={setNodeRef} data-column={id} style={{ width: 150, flex: 'none', height: isNarrow ? 700 : 300, border: '1px solid' }}>{children}</div>
}
function Board() {
  const [at, setAt] = useState('a')
  const [drops, setDrops] = useState<string[]>([])
  const [isDragged, setDragged] = useState(false)
  const sensors = useBoardSensors()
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
      <div style={{ display: 'flex', ...(isNarrow ? { height: 320, overflow: 'auto' } : {}) }} data-board="" data-drops={drops.join(' ')} data-dragged={isDragged}>
        {COLUMNS.map((id) => <Column key={id} id={id}>{at === id && <Card />}</Column>)}
      </div>
      <DragOverlay dropAnimation={null}>{isDragged ? <div style={{ width: 80, height: 40 }}>Card</div> : null}</DragOverlay>
    </DndContext>
  )
}

createRoot(document.getElementById('root')!).render(<Board />)
