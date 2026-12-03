import { describe, expect, it } from 'vitest'
import { projectGameInvites } from './distributedArena'

const op = (id: string, actor: string, target: string, createdAt = 1) => ({
  record: { type: 'game.invite', operationId: id, actorId: actor, payload: { targetId: target }, createdAt },
})

describe('projectGameInvites', () => {
  it('splits invites into incoming and outgoing around one identity', () => {
    const state = projectGameInvites([
      op('i1', 'alice', 'me'),
      op('o1', 'me', 'bob'),
      op('x1', 'carol', 'dave'),
      { record: { type: 'post.create', operationId: 'p1', actorId: 'alice', payload: {} } },
    ], 'me')
    expect(state.incoming.map((i) => i.id)).toEqual(['i1'])
    expect(state.outgoing.map((i) => i.id)).toEqual(['o1'])
  })

  it('ignores malformed rows and needs a self id', () => {
    expect(projectGameInvites([op('i1', 'alice', 'me')], null)).toEqual({ incoming: [], outgoing: [] })
    expect(projectGameInvites([{ record: { type: 'game.invite', actorId: 'a' } }], 'me')).toEqual({ incoming: [], outgoing: [] })
  })
})