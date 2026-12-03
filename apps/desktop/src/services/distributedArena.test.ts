import { describe, expect, it } from 'vitest'
import { projectGameInvites, projectGameMatches } from './distributedArena'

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

  it('projects matches around one identity', () => {
    const matches = projectGameMatches([
      { record: { type: 'game.match', operationId: 'm1', actorId: 'me', payload: { opponentId: 'bob', inviteId: 'inv1' }, createdAt: 1 } },
      { record: { type: 'game.match', operationId: 'm2', actorId: 'alice', payload: { opponentId: 'me', inviteId: 'inv2' }, createdAt: 2 } },
      { record: { type: 'game.match', operationId: 'm3', actorId: 'x', payload: { opponentId: 'y', inviteId: 'inv3' }, createdAt: 3 } },
    ], 'me')
    expect(matches.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(projectGameMatches([], null)).toEqual([])
  })

  it('marks a match ended when a game.end op references it', () => {
    const matches = projectGameMatches([
      { record: { type: 'game.match', operationId: 'm1', actorId: 'me', payload: { opponentId: 'bob', inviteId: 'inv1' }, createdAt: 1 } },
      { record: { type: 'game.end', operationId: 'e1', actorId: 'me', payload: { opponentId: 'bob', inviteId: 'inv1' }, createdAt: 2 } },
    ], 'me')
    expect(matches[0].ended).toBe(true)
  })

  it('ignores malformed rows and needs a self id', () => {
    expect(projectGameInvites([op('i1', 'alice', 'me')], null)).toEqual({ incoming: [], outgoing: [] })
    expect(projectGameInvites([{ record: { type: 'game.invite', actorId: 'a' } }], 'me')).toEqual({ incoming: [], outgoing: [] })
  })
})