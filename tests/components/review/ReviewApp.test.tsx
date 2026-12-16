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

const star = (n: number) => fireEvent.click(screen.getByRole('button', { name: `${n} star${n === 1 ? '' : 's'}` }))

describe('ReviewApp (/review)', () => {
  it('starts with five stars and the heading', () => {
    render(<ReviewApp />)
    expect(screen.getByRole('heading', { name: 'How was your visit?' })).toBeInTheDocument()
    expect(screen.getByText('Tap a star. It only takes a few seconds.')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /star/ })).toHaveLength(5)
  })

  it('4 or 5 stars: a big Google button with what to expect, a Facebook link, and a private note on request', () => {
    render(<ReviewApp />)
    star(5)
    expect(screen.getByText('That makes our day!')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Leave a Google review' })).toHaveAttribute('href', REVIEW_LINKS.google)
    expect(screen.getByRole('link', { name: 'Or recommend us on Facebook' })).toHaveAttribute('href', REVIEW_LINKS.facebook)
    expect(screen.queryByLabelText(/What happened/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Rather tell us privately? Send a note' }))
    expect(screen.getByLabelText(/What happened/)).toBeInTheDocument()
    expect(capture).toHaveBeenCalledWith('review_rating', { rating: 5 })
  })

  it('1 to 3 stars: the make-it-right form, with the public review links still there', () => {
    render(<ReviewApp />)
    star(2)
    expect(screen.getByText('We’re sorry it wasn’t great.')).toBeInTheDocument()
    expect(screen.getByLabelText(/What happened/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Phone/)).toBeInTheDocument()
    expect(screen.getByText('(optional)')).toBeInTheDocument()
    expect(screen.getByText('You can also leave a public review on Google or Facebook.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Google' })).toHaveAttribute('href', REVIEW_LINKS.google)
    fireEvent.click(screen.getByRole('link', { name: 'Facebook' }))
    expect(capture).toHaveBeenCalledWith('review_link_click', { site: 'facebook', rating: 2 })
  })

  it('never mentions a gift card on screen', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: { ok: true } }) }))
    vi.stubGlobal('fetch', fetchMock)
    const { container } = render(<ReviewApp />)
    star(1)
    expect(container.textContent).not.toMatch(/gift|card|\$20/i)
    fireEvent.change(screen.getByLabelText(/What happened/), { target: { value: 'Broken glue gun' } })
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: 'Dana Planner' } })
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'kaden+ui@ourhometownstudio.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to Catherine' }))
    expect(await screen.findByText('Thank you for telling us.')).toBeInTheDocument()
    expect(screen.getByText('Catherine will be in touch soon.')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/gift|card|\$20/i)
    expect(JSON.parse((fetchMock.mock.calls[0] as any)[1].body)).toMatchObject({ rating: 1, text: 'Broken glue gun', name: 'Dana Planner', email: 'kaden+ui@ourhometownstudio.com', phone: '' })
    // Analytics carries the stars only.
    expect(capture).toHaveBeenCalledWith('feedback_submitted', { rating: 1 })
    expect(JSON.stringify(capture.mock.calls)).not.toMatch(/Dana|kaden|glue/)
  })

  it('shows the server’s problem next to the field', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: 'Add your name.', field: 'name' }) })))
    render(<ReviewApp />)
    star(3)
    fireEvent.click(screen.getByRole('button', { name: 'Send to Catherine' }))
    expect(await screen.findByText('Add your name.')).toBeInTheDocument()
  })
})
