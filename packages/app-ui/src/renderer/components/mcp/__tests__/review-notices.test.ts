import { describe, expect, it } from 'bun:test'
import { ReviewNotices } from '../review-notices'

const review = (projectRoot: string, hash: string, status: string) => ({ projectRoot, hash, status })

describe('ReviewNotices', () => {
  it('announces a folder once for its contents, and again when they changed', () => {
    const notices = new ReviewNotices()
    expect(notices.next([review('/a', '1', 'pending'), review('/b', '1', 'approved')])).toEqual({ show: [review('/a', '1', 'pending')], dismiss: [] })
    expect(notices.next([review('/a', '1', 'pending')])).toEqual({ show: [], dismiss: [] })
    expect(notices.next([review('/a', '2', 'pending')])).toEqual({ show: [review('/a', '2', 'pending')], dismiss: [] })
  })

  it('takes a notice away that was answered in another browser, or whose folder is gone (#1113)', () => {
    const notices = new ReviewNotices()
    notices.next([review('/a', '1', 'pending'), review('/b', '1', 'pending')])
    expect(notices.next([review('/a', '1', 'approved'), review('/b', '1', 'pending')])).toEqual({ show: [], dismiss: ['/a'] })
    expect(notices.next([])).toEqual({ show: [], dismiss: ['/b'] })
    expect(notices.next([])).toEqual({ show: [], dismiss: [] })
  })
})
