/**
 * More › Review notes: private notes from /review, newest first. A 1–3 star
 * note that didn't match a paid visit waits here for "Send $20 card" or "No card".
 */
import { useEffect, useState } from 'react'
import type { Feedback } from '@lib/review-feedback-rules'
import { api } from '../classes/api'
import { Failed, Skeleton } from '../shell/items'
import { SheetFrame } from '../shell/Sheet'
import { FeedbackCard, type FeedbackAction } from './FeedbackCard'

const ENDPOINT = '/api/admin/feedback.json'

export function FeedbackSheet() {
  const [feedback, setFeedback] = useState<Feedback[] | null>(null)
  const [error, setError] = useState('')
  const [tries, setTries] = useState(0)

  useEffect(() => {
    let live = true
    setError('')
    api<{ feedback: Feedback[] }>(ENDPOINT).then((r) => {
      if (!live) return
      if (r.ok && r.data) setFeedback(r.data.feedback)
      else setError(r.error ?? 'The notes couldn’t be loaded.')
    })
    return () => { live = false }
  }, [tries])

  /** Null when it worked, else the problem in plain words. */
  async function act(id: string, action: FeedbackAction): Promise<string | null> {
    const r = await api<{ feedback: Feedback }>(ENDPOINT, { id, action })
    if (r.data?.feedback) setFeedback((cur) => (cur ?? []).map((f) => (f.id === id ? r.data!.feedback : f)))
    return r.ok ? null : r.error ?? 'That didn’t work. Try again.'
  }

  const waiting = (feedback ?? []).filter((f) => f.giftStatus === 'held').length
  return (
    <SheetFrame tall title="Review notes" subtitle={feedback ? (waiting ? `${waiting} waiting on you · ${feedback.length} in all` : `${feedback.length} in all`) : 'Private notes from the review page'}>
      <p className="adm-muted" style={{ margin: '0 0 1rem' }}>Private notes people send from ourhometownstudio.com/review. Newest first.</p>
      {error && <Failed message={error} onRetry={() => setTries((n) => n + 1)} />}
      {!error && !feedback && <Skeleton rows={3} label="Loading the notes" />}
      {feedback?.length === 0 && <p className="adm-muted">No notes yet.</p>}
      <div style={{ display: 'grid', gap: '1rem' }}>
        {feedback?.map((f) => <FeedbackCard key={f.id} feedback={f} onAction={act} />)}
      </div>
    </SheetFrame>
  )
}
