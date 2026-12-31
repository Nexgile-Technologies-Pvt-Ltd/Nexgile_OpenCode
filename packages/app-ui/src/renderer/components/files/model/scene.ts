/** Draws a model on a canvas with the graphics card, only when something changed: an open viewer that nobody touches costs nothing. */
import { Color, DirectionalLight, EdgesGeometry, HemisphereLight, LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial, NeutralToneMapping, PerspectiveCamera, PMREMGenerator, Scene, Vector3, WebGLRenderer, type WebGLRenderTarget, Box3 } from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { freeModel, materialsOf, type ShownModel } from './load'
import type { View } from './view'

export interface ModelScene {
  show(view: View): void
  setWire(isWire: boolean): void
  /** The canvas has another size now. */
  resize(): void
  /** What is seen now, as a PNG on a plain ground. */
  picture(): Promise<Blob>
  /** Gives everything back: the canvas is not used again. */
  free(): void
}

/** Edges are found once, triangle by triangle: with more than this the model would come seconds later. */
const MOST_FOR_EDGES = 60_000
const EDGE_DEGREES = 30
const FIELD = 32
/** The free edge around the model. */
const AIR = 1.12
const GROUND = 0xecf0f2

/** How far the outermost corner is from the middle: a ball fills the picture as a box does, which the box around it would not say. */
function farthest(meshes: readonly Mesh[], from: Vector3): number {
  const corner = new Vector3()
  let most = 0
  for (const mesh of meshes) {
    const corners = mesh.geometry.getAttribute('position')
    for (let i = 0; i < corners.count; i++) most = Math.max(most, corner.fromBufferAttribute(corners, i).applyMatrix4(mesh.matrixWorld).distanceToSquared(from))
  }
  return Math.sqrt(most)
}

function roomFor(renderer: WebGLRenderer): WebGLRenderTarget {
  const maker = new PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const around = maker.fromScene(room, 0.04, 0.1, 100, { size: 64 })
  room.dispose()
  maker.dispose()
  return around
}

/** Throws when the browser gives no drawing by the graphics card. */
export function createModelScene(canvas: HTMLCanvasElement, { object, triangles }: ShownModel): ModelScene {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' })
  renderer.toneMapping = NeutralToneMapping
  const scene = new Scene()
  const camera = new PerspectiveCamera(FIELD, 1, 0.01, 100)
  const meshes: Mesh[] = []
  object.traverse(one => { if (one instanceof Mesh) meshes.push(one) })
  // Metal only shows what is around it: a room. Without a graphics card it takes seconds to draw, so nothing else gets one
  const hasMetal = meshes.flatMap(materialsOf).some(material => material instanceof MeshStandardMaterial && (material.metalness > 0.2 || !!material.metalnessMap))
  const around = hasMetal ? roomFor(renderer) : null
  scene.environment = around?.texture ?? null
  scene.environmentIntensity = 0.6
  // The light moves with the eye, so no side that one looks at is dark
  const light = new DirectionalLight(0xffffff, 1.8)
  light.position.set(-0.6, 1, 0.8)
  camera.add(light, light.target)
  light.target.position.set(0, 0, -1)
  scene.add(camera, new HemisphereLight(0xffffff, 0x7b898f, around ? 0.6 : 1.9), object)

  const center = new Box3().setFromObject(object).getCenter(new Vector3())
  const radius = farthest(meshes, center) || 1

  const edges: LineSegments[] = []
  const line = new LineBasicMaterial({ color: 0x35474f, transparent: true, opacity: 0.75 })
  if (triangles <= MOST_FOR_EDGES) {
    for (const mesh of meshes) {
      const materials = materialsOf(mesh)
      // A picture on the surface says enough; what bends would leave its edges behind
      if ('isSkinnedMesh' in mesh || 'isInstancedMesh' in mesh || materials.some(material => 'map' in material && material.map)) continue
      for (const material of materials) Object.assign(material, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })
      const edge = new LineSegments(new EdgesGeometry(mesh.geometry, EDGE_DEGREES), line)
      mesh.add(edge)
      edges.push(edge)
    }
  }

  let view: View | null = null
  let asked = 0
  const draw = () => {
    asked = 0
    if (!view) return
    const { width, height } = canvas
    camera.aspect = width / height || 1
    // The ball around the model fits in the narrower direction
    const half = (Math.min(1, camera.aspect) * Math.tan((FIELD * Math.PI) / 360))
    const far = (radius * AIR) / Math.sin(Math.atan(half)) / view.zoom
    const [flat, up] = [Math.cos(view.above), Math.sin(view.above)]
    const back = new Vector3(Math.sin(view.around) * flat, up, Math.cos(view.around) * flat)
    const right = new Vector3(Math.cos(view.around), 0, -Math.sin(view.around))
    const top = new Vector3().crossVectors(back, right)
    // What is as high as the picture, where the model stands
    const high = 2 * far * view.zoom * Math.tan((FIELD * Math.PI) / 360)
    const middle = center.clone().addScaledVector(right, view.moved[0] * high).addScaledVector(top, view.moved[1] * high)
    camera.position.copy(middle).addScaledVector(back, far)
    camera.up.copy(top)
    camera.lookAt(middle)
    camera.near = Math.max(far - radius * 2.5, far / 1_000)
    camera.far = far + radius * 4
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
  }
  const soon = () => { asked ||= requestAnimationFrame(draw) }
  // After the computer slept the card may have forgotten everything; three puts it back
  canvas.addEventListener('webglcontextrestored', soon)

  return {
    show(next) {
      view = next
      soon()
    },
    setWire(isWire) {
      for (const material of meshes.flatMap(materialsOf)) if ('wireframe' in material) material.wireframe = isWire
      for (const edge of edges) edge.visible = !isWire
      soon()
    },
    resize() {
      const { clientWidth, clientHeight } = canvas
      if (!clientWidth || !clientHeight) return
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
      renderer.setSize(clientWidth, clientHeight, false)
      cancelAnimationFrame(asked)
      // Now, not with the next picture: a canvas that got another size is empty
      draw()
    },
    picture() {
      scene.background = new Color(GROUND)
      draw()
      const made = new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))), 'image/png'))
      scene.background = null
      soon()
      return made
    },
    free() {
      cancelAnimationFrame(asked)
      canvas.removeEventListener('webglcontextrestored', soon)
      for (const edge of edges) edge.geometry.dispose()
      line.dispose()
      freeModel(object)
      around?.dispose()
      renderer.dispose()
    },
  }
}
