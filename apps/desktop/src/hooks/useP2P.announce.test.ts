import { describe, expect, it } from 'vitest'
import { broadcastAnnounce } from './useP2P'
import type { SwarmAnnounce } from '../utils/p2pSwarm'

const OPEN = 1
const socket = () => ({ readyState: OPEN, bufferedAmount: 0, send: (s: string) => { out.push(s) } })
let out: string[] = []

function announce(id: string): SwarmAnnounce {
  return { type: 'IMAGE_ANNOUNCE', payload: { id } } as unknown as SwarmAnnounce
}

describe('broadcastAnnounce', () => {
  it('copies an announcement to the central relay as well as the home node', () => {
    out = []
    const home = socket() as unknown as WebSocket
    const central = socket() as unknown as WebSocket
    broadcastAnnounce(home, central, [], announce('obj-1'))
    expect(out).toHaveLength(2)
    for (const raw of out) {
      const frame = JSON.parse(raw)
      expect(frame.type).toBe('SWARM_FRAME')
      expect(frame.swarm.payload.id).toBe('obj-1')
    }
  })

  it('still works when the central relay is down', () => {
    out = []
    const home = socket() as unknown as WebSocket
    broadcastAnnounce(home, null, [], announce('obj-2'))
    expect(out).toHaveLength(1)
  })
})
