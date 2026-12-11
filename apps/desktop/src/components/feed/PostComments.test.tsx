// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { PostComments } from './PostComments'

vi.mock('../../utils/sounds', () => ({ playMsgReceive: vi.fn() }))

const post = { id: 'p1' } as never
const comment = (over: Record<string, unknown>) => ({
  id: 'c1', author_id: 'a1', author_name: 'Alice', text: 'hi',
  created_at: new Date().toISOString(), like_count: 0, ...over,
}) as never

describe('PostComments', () => {
  it('shows a reply to a reply instead of dropping it', () => {
    render(<PostComments post={post} comments={[
      comment({ id: 'a', text: 'top' }),
      comment({ id: 'b', text: 'reply to top', parent_comment_id: 'a' }),
      comment({ id: 'c', text: 'reply to reply', parent_comment_id: 'b' }),
    ]} />)
    expect(screen.getByText('top')).toBeTruthy()
    expect(screen.getByText('reply to top')).toBeTruthy()
    expect(screen.getByText('reply to reply')).toBeTruthy()
  })

  it('offers no report button when the caller cannot report', () => {
    render(<PostComments post={post} comments={[comment({ id: 'a', text: 'top' })]} />)
    expect(screen.queryByLabelText(/Report comment/)).toBeNull()
  })
})
