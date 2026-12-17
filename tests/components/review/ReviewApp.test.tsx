import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ReviewApp from '@components/review/ReviewApp'
import { REVIEW_LINKS } from '@config/review-content'

const capture = vi.fn()
beforeEach(() => {
  capture.mockReset()
  ;(window as any).posthog = { capture }
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete (window as any).posthog
})

const openNote = () => fireEvent.click(screen.getByRole('button', { name: 'Something not right? Tell us privately' }))

describe('ReviewApp (/review)', () => {
  it('has no stars: the Google button comes first, with what to expect, then Facebook', () => {
    render(<ReviewApp />)
    expect(screen.getByRole('heading', { name: 'Thanks for making something with us!' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /star/i })).toBeNull()
    expect(screen.getByRole('link', { name: 'Leave a Google review' })).toHaveAttribute('href', REVIEW_LINKS.google)
    expect(screen.getByText('Opens our Google page. Tap the stars and write a line or two.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Or recommend us on Facebook' })).toHaveAttribute('href', REVIEW_LINKS.facebook)
    expect(screen.queryByLabelText(/What happened/)).toBeNull()
  })

  it('counts which review link was tapped, nothing else', () => {
    render(<ReviewApp />)
    fireEvent.click(screen.getByRole('link', { name: 'Leave a Google review' }))
    fireEvent.click(screen.getByRole('link', { name: 'Or recommend us on Facebook' }))
    expect(capture).toHaveBeenCalledWith('review_link_click', { site: 'google' })
    expect(capture).toHaveBeenCalledWith('review_link_click', { site: 'facebook' })
  })

  it('the private note opens on request, under the public links (which stay)', () => {
    render(<ReviewApp />)
    openNote()
    expect(screen.getByText('Tell us what happened.')).toBeInTheDocument()
    expect(screen.getByLabelText(/What happened/)).toBeInTheDocument()
    expect(screen.getByText('(optional)')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Leave a Google review' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Something not right? Tell us privately' })).toBeNull()
  })

  it('sends the note with no stars and never mentions a gift card on screen', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: { ok: true } }) }))
    vi.stubGlobal('fetch', fetchMock)
    const { container } = render(<ReviewApp />)
    openNote()
    expect(container.textContent).not.toMatch(/gift|card|\$20/i)
    fireEvent.change(screen.getByLabelText(/What happened/), { target: { value: 'Broken glue gun' } })
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: 'Dana Planner' } })
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'kaden+ui@ourhometownstudio.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to Catherine' }))
    expect(await screen.findByText('Thank you for telling us.')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/gift|card|\$20/i)
    const body = JSON.parse((fetchMock.mock.calls[0] as any)[1].body)
    expect(body).toMatchObject({ text: 'Broken glue gun', name: 'Dana Planner', email: 'kaden+ui@ourhometownstudio.com', phone: '' })
    expect(body).not.toHaveProperty('rating')
    expect(capture).toHaveBeenCalledWith('feedback_submitted', {})
    expect(JSON.stringify(capture.mock.calls)).not.toMatch(/Dana|kaden|glue/)
  })

  it('shows the server’s problem next to the field', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: 'Add your name.', field: 'name' }) })))
    render(<ReviewApp />)
    openNote()
    fireEvent.click(screen.getByRole('button', { name: 'Send to Catherine' }))
    expect(await screen.findByText('Add your name.')).toBeInTheDocument()
  })
})
