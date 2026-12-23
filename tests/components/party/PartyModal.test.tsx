import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { cleanup as cleanupRender } from '@testing-library/react'
import PartyModal from '@components/party/PartyModal'
import { CONTACT_MESSAGES } from '@lib/contact-rules'
import { configPartySettings, publicPartyFacts } from '@lib/parties/party-times'
import { CONFIG_STUDIO_DAYS } from '@config/studio-days'
import type { PartyAddOn, PartyPackage, PartySettings } from '@lib/parties/types'

// The real form loads Square's Web Payments SDK; stand in a ref that tokenizes and reports itself ready.
let paymentFormReady = true
vi.mock('@components/checkout/PaymentForm', async () => {
  const { forwardRef, useImperativeHandle, useEffect } = await import('react')
  return {
    default: forwardRef((props: { onReadyChange?: (ready: boolean) => void }, ref: any) => {
      useImperativeHandle(ref, () => ({ tokenize: async () => ({ token: 'cnon:test-token', kind: 'card' }) }))
      useEffect(() => {
        props.onReadyChange?.(paymentFormReady)
      }, [])
      return <div data-testid="payment-form" />
    }),
  }
})

// Noon Central on Sunday 27 Sep 2026. Parties start Sat 7 Nov, so dates run 7 Nov to 11 Nov.
const NOW = new Date('2026-09-27T17:00:00.000Z')
// Saturday 7 Nov 2026, Central (CST, UTC-6) — the first party weekend. Saturday has one
// party time (1:30 PM); Sunday 8 Nov has two (1:00 and 3:30 PM).
const SAT = '2026-11-07'
const SUN = '2026-11-08'
const slot = (iso: string) => ({ startAt: iso, endAt: new Date(Date.parse(iso) + 90 * 60_000).toISOString(), durationMinutes: 90 })
const SAT_1 = slot('2026-11-07T19:30:00.000Z')
const SUN_1 = slot('2026-11-08T19:00:00.000Z')
const SUN_3 = slot('2026-11-08T21:30:00.000Z')

const crafts = [
  { id: 'c-bling', name: 'Bedazzle & Bling', perHeadCents: 1500, description: 'Line one.\n\nEveryone picks their own.\n\nEach guest goes home with it. Ages 8 and up.', imageUrl: 'https://img.example/bling.jpg' },
  { id: 'c-keys', name: 'Bubble Letter Keychains', perHeadCents: 2000, description: 'Spell any word in chunky bubble letters.', imageUrl: 'https://img.example/keys.jpg', popular: true },
  { id: 'c-patch', name: 'Patch & Personalize', perHeadCents: 2500, description: 'Made for your group.', personalized: true },
]
const serviceInfo = {
  service: { id: 'svc', name: 'Whole Studio Party' },
  variationId: 'var-party',
  variationVersion: 7,
  durationMinutes: 90,
  basePriceCents: 30000,
  teamMemberId: 'tm',
  crafts,
}

type Answer = { status?: number; body: unknown } | (() => never)
let answers: Record<string, Answer>
let fetchMock: ReturnType<typeof vi.fn>

function respond(answer: Answer) {
  if (typeof answer === 'function') return answer()
  const status = answer.status ?? 200
  return { ok: status >= 200 && status < 300, status, json: async () => answer.body }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  )
  answers = {
    'service-info': { body: { data: serviceInfo } },
    'available-dates': { body: { data: { dates: [SAT, SUN], bookedDates: [], times: { [SAT]: [SAT_1], [SUN]: [SUN_1] }, windowDays: 90 } } },
    availability: { body: { data: { slots: [SAT_1] } } },
    book: { body: { data: { bookingId: 'bk-1', hostToken: 'host-key', receiptUrl: 'https://squareup.com/receipt/9', totalCharged: 30000, emailSent: true } } },
  }
  fetchMock = vi.fn(async (url: string) => {
    const key = Object.keys(answers).find((k) => String(url).includes(`/${k}.json`))
    if (!key) throw new Error(`unexpected request: ${url}`)
    return respond(answers[key])
  })
  vi.stubGlobal('fetch', fetchMock)
  // A small stand-in: the test environment's own storage is not complete.
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, String(v)),
    removeItem: (k: string) => void kept.delete(k),
    clear: () => kept.clear(),
  })
})

afterEach(() => {
  paymentFormReady = true
  try { sessionStorage.clear() } catch { /* none */ }
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const requestsTo = (name: string) => fetchMock.mock.calls.filter(([url]) => String(url).includes(`/${name}.json`))
const next = () => fireEvent.click(screen.getByRole('button', { name: /^(Continue|Book this craft)$/ }))

function open(props: Partial<Parameters<typeof PartyModal>[0]> = {}) {
  const onClose = vi.fn()
  render(<PartyModal onClose={onClose} {...props} />)
  return { onClose }
}

async function pickCraft(name = 'Bubble Letter Keychains') {
  const title = await screen.findByText(name)
  fireEvent.click(title.closest('button')!)
}

/** The date step opens on "What kind of party?": weekend or weeknight. */
async function chooseKind(kind: 'Weekend' | 'Weeknight' = 'Weekend') {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${kind}`) }))
}

/** Tap a date on the month calendar, choosing "Weekend" first when the whole-studio package asks for the kind. */
async function pickDate(label: string) {
  await waitFor(() => expect(screen.queryByRole('button', { name: label }) ?? screen.queryByRole('button', { name: /^Weekend/ })).toBeTruthy())
  if (!screen.queryByRole('button', { name: label })) fireEvent.click(screen.getByRole('button', { name: /^Weekend/ }))
  fireEvent.click(await screen.findByRole('button', { name: label }))
}

async function toWhen() {
  await pickCraft()
  next()
  await chooseKind()
  await screen.findByRole('button', { name: 'Saturday, November 7, 2026' })
}

async function toGuests(day = 'Saturday, November 7, 2026', time = '1:30 PM') {
  await toWhen()
  fireEvent.click(screen.getByRole('button', { name: day }))
  fireEvent.click(await screen.findByRole('button', { name: time }))
  next()
  await screen.findByText('About how many guests?')
}

async function toPay(day?: string, time?: string) {
  await toGuests(day, time)
  next()
  await screen.findByTestId('payment-form')
}

function fillContact() {
  for (const [label, value] of [['First name', 'Ada'], ['Last name', 'Lovelace'], ['Email', 'ada@example.com'], ['Phone', '(256) 555-0123']] as const) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  const heard = screen.queryByLabelText(/How did you hear about us\?/)
  if (heard) fireEvent.change(heard, { target: { value: 'friend' } })
}

async function pay(date = 'Nov 7', amount = '$300') {
  fillContact()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(await screen.findByRole('button', { name: `Pay ${amount} and reserve ${date}` }))
}

describe('PartyModal — the craft step', () => {
  it('opens in the shared panel, named "Book a party"', async () => {
    open()
    expect(await screen.findByRole('dialog')).toHaveAccessibleName('Book a party')
    expect(await screen.findByText('Step 1 of 4')).toBeInTheDocument()
  })

  it('shows every craft with its price per person, whole dollars without ".00"', async () => {
    open()
    expect(await screen.findByText('$20 a person')).toBeInTheDocument()
    expect(screen.getByText('$15 a person')).toBeInTheDocument()
    expect(screen.queryByText(/\.00/)).toBeNull()
  })

  it('says what is missing when Continue is tapped with no craft chosen', async () => {
    open()
    await screen.findByText('Bubble Letter Keychains')
    next()
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a craft to continue.')
    expect(screen.getByText('Step 1 of 4')).toBeInTheDocument()
  })

  it('has no Back button on the first step', async () => {
    open()
    await screen.findByText('Bubble Letter Keychains')
    expect(screen.queryByRole('button', { name: /Back/ })).toBeNull()
  })

  it('keeps a made-to-order craft from moving on until it is acknowledged', async () => {
    open()
    await pickCraft('Patch & Personalize')
    next()
    expect(screen.getByRole('alert')).toHaveTextContent(/made to order/)
    fireEvent.click(screen.getByRole('checkbox'))
    next()
    expect(await screen.findByText('What kind of party?')).toBeInTheDocument()
  })

  describe('a craft that arrives from a craft card or a shared link', () => {
    it('still opens on the craft step, with that craft first, selected and fully described', async () => {
      open({ initialCraftId: 'c-bling' })
      const pressed = await screen.findByRole('button', { pressed: true })
      expect(pressed).toHaveTextContent('Bedazzle & Bling')
      expect(screen.getByText('Step 1 of 4')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Read less' })).toHaveAttribute('aria-expanded', 'true')
      // First in the list, ahead of the craft that is first in the catalogue order.
      const names = screen.getAllByRole('button', { pressed: undefined }).map((b) => b.textContent)
      expect(names.findIndex((n) => n?.includes('Bedazzle & Bling'))).toBeLessThan(names.findIndex((n) => n?.includes('Bubble Letter Keychains')))
    })

    it('offers "Book this craft", and lets the choice be changed', async () => {
      open({ initialCraftId: 'c-bling' })
      expect(await screen.findByRole('button', { name: 'Book this craft' })).toBeInTheDocument()
      await pickCraft('Bubble Letter Keychains')
      expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument()
    })

    it('closes without asking when nothing else has been chosen', async () => {
      const { onClose } = open({ initialCraftId: 'c-bling' })
      await screen.findByRole('button', { name: 'Book this craft' })
      fireEvent.click(screen.getByRole('button', { name: 'Close' }))
      expect(onClose).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('alertdialog')).toBeNull()
    })
  })
})

describe('PartyModal — weekend or weeknight', () => {
  // Monday 9 Nov 2026: one weeknight party, 6:00 to 8:00 PM Central (CST, UTC-6).
  const MON = '2026-11-09'
  const MON_6 = { startAt: '2026-11-10T00:00:00.000Z', endAt: '2026-11-10T02:00:00.000Z', durationMinutes: 120 }
  const withWeeknight = () => {
    answers['available-dates'] = {
      body: { data: { dates: [SAT, SUN, MON], bookedDates: [], times: { [SAT]: [SAT_1], [SUN]: [SUN_1], [MON]: [MON_6] }, windowDays: 90 } },
    }
  }

  it('asks what kind of party first, and shows no dates until one is picked', async () => {
    withWeeknight()
    open()
    await pickCraft()
    next()
    expect(await screen.findByText('What kind of party?')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Weekend/ })).toHaveTextContent('Fri–Sun$300 studio fee + crafts')
    expect(screen.getByRole('button', { name: /^Weeknight/ })).toHaveTextContent('Mon–Wed, 6–8 PMNo studio fee · $300 minimum')
    expect(screen.queryByRole('button', { name: 'Saturday, November 7, 2026' })).toBeNull()
    next()
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a weekend or weeknight party to continue.')
  })

  it('shows only that kind’s dates, and switching lets go of a date of the other kind', async () => {
    withWeeknight()
    open()
    await pickCraft()
    next()
    await chooseKind('Weeknight')
    expect(screen.getByRole('button', { name: 'Monday, November 9, 2026' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Saturday, November 7, 2026' })).toBeNull()
    expect(screen.getByText('Weeknight parties are 2 hours, 6–8 PM. The whole studio, just your group.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Monday, November 9, 2026' }))
    expect(screen.getByRole('button', { name: '6:00 PM' })).toBeInTheDocument()
    await chooseKind('Weekend')
    expect(screen.queryByRole('button', { name: '6:00 PM' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Saturday, November 7, 2026' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Monday, November 9, 2026' })).toBeNull()
  })

  it('marks a kind with nothing open, and it cannot be picked', async () => {
    open()
    await pickCraft()
    next()
    const weeknight = await screen.findByRole('button', { name: /^Weeknight/ })
    expect(weeknight).toHaveTextContent('Nothing open right now')
    expect(weeknight).toBeDisabled()
  })

  it('a weeknight party pays $300 as a craft credit, books 2 hours, and says so when booked', async () => {
    withWeeknight()
    open()
    await pickCraft()
    next()
    await chooseKind('Weeknight')
    fireEvent.click(screen.getByRole('button', { name: 'Monday, November 9, 2026' }))
    fireEvent.click(screen.getByRole('button', { name: '6:00 PM' }))
    next()
    await screen.findByText('About how many guests?')
    const summary = screen.getByRole('region', { name: 'Price summary' })
    expect(summary).toHaveTextContent('Craft credit, holds Mon, Nov 9 at 6:00 PM$300')
    expect(summary).toHaveTextContent('No studio fee on weeknights.')
    expect(summary).toHaveTextContent('Crafts$0Your $300 covers the crafts.')
    expect(summary).toHaveTextContent('Estimated party totalabout $300')
    expect(summary).not.toHaveTextContent('Studio fee')
    next()
    await screen.findByTestId('payment-form')
    expect(screen.getByText(/your \$300 counts toward crafts/)).toBeInTheDocument()
    await pay('Nov 9')
    await screen.findByText('You’re booked')
    const body = JSON.parse(requestsTo('book')[0][1].body)
    expect(body.startTime).toBe(MON_6.startAt)
    // The server works the 2-hour length out from the start; the browser sends none.
    expect(body.durationMinutes).toBeUndefined()
    expect(screen.getByText(/craft credit paid\. It counts toward your crafts\./)).toBeInTheDocument()
  })

  it('a ?date= link to a weeknight skips the choice: that kind is picked, the date chosen', async () => {
    withWeeknight()
    answers.availability = { body: { data: { slots: [MON_6] } } }
    open({ initialDate: MON })
    await pickCraft()
    next()
    expect(await screen.findByRole('button', { name: /^Weeknight/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Monday, November 9, 2026' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '6:00 PM' })).toBeInTheDocument()
  })
})

describe('PartyModal — the month calendar', () => {
  async function toCalendar() {
    open()
    await pickCraft()
    next()
    await chooseKind()
    return screen.findByRole('group', { name: 'Dates in November 2026' })
  }

  it('opens on the month of the first open date, weeks starting on Monday', async () => {
    const grid = await toCalendar()
    expect(screen.getByText('November 2026')).toBeInTheDocument()
    // Nov 2026 starts on a Sunday: six blank Monday-to-Saturday cells first.
    const cells = Array.from(grid.children)
    expect(cells.slice(0, 6).every((c) => c.textContent === '')).toBe(true)
    expect(cells[6].textContent).toBe('1')
  })

  it('only open dates are buttons; other days are faded, not tappable', async () => {
    const grid = await toCalendar()
    expect(within(grid).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Saturday, November 7, 2026',
      'Sunday, November 8, 2026',
    ])
    expect(within(grid).getByText('5')).not.toHaveAttribute('role')
  })

  it('pages from this month to the last month of the booking window, and no further', async () => {
    await toCalendar()
    const prev = screen.getByRole('button', { name: 'Previous month' })
    const nextMonth = screen.getByRole('button', { name: 'Next month' })
    fireEvent.click(prev)
    fireEvent.click(prev)
    expect(screen.getByText('September 2026')).toBeInTheDocument()
    expect(prev).toBeDisabled()
    for (let i = 0; i < 4; i++) fireEvent.click(nextMonth)
    // Today is 27 Sep; 90 days out is 26 Dec.
    expect(screen.getByText('December 2026')).toBeInTheDocument()
    expect(nextMonth).toBeDisabled()
  })

  it('shows a closure as closed (the Christmas holidays)', async () => {
    await toCalendar()
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }))
    expect(screen.getByRole('img', { name: 'Monday, December 21, 2026, closed for the Christmas holidays' })).toBeInTheDocument()
  })

  it('a ?date= link opens on that date’s month with it picked', async () => {
    const DEC = '2026-12-05'
    const DEC_1 = slot('2026-12-05T20:00:00.000Z')
    answers['available-dates'] = { body: { data: { dates: [SAT, DEC], bookedDates: [], times: { [SAT]: [SAT_1], [DEC]: [DEC_1] }, windowDays: 90 } } }
    answers.availability = { body: { data: { slots: [DEC_1] } } }
    open({ initialDate: DEC })
    await pickCraft()
    next()
    expect(await screen.findByText('December 2026')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Saturday, December 5, 2026' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('PartyModal — dates and times', () => {
  it('shows the times for a date at once, from what came with the dates', async () => {
    open()
    await toWhen()
    fireEvent.click(screen.getByRole('button', { name: 'Saturday, November 7, 2026' }))
    expect(screen.getByRole('button', { name: '1:30 PM' })).toBeInTheDocument()
    expect(requestsTo('availability')).toHaveLength(0)
  })

  it('UI review: tapping a date slides its start times into view (they sit under the date list)', async () => {
    const scrolled: Element[] = []
    const proto = Element.prototype as any
    const before = proto.scrollIntoView
    proto.scrollIntoView = function (this: Element) { scrolled.push(this) }
    try {
      open()
      await toWhen()
      fireEvent.click(screen.getByRole('button', { name: 'Saturday, November 7, 2026' }))
      await waitFor(() => expect(scrolled).toContain(screen.getByTestId('party-start-times')))
      expect(screen.getByTestId('party-start-times')).toHaveTextContent('Start time · Sat, Nov 7')
    } finally {
      proto.scrollIntoView = before
    }
  })

  it('shows a fully booked date as "Booked", not as missing', async () => {
    // Saturday's one time (1:30 PM) is taken, so the whole date is booked.
    answers['available-dates'] = { body: { data: { dates: [SUN], bookedDates: [SAT], times: { [SUN]: [SUN_1] }, windowDays: 90 } } }
    open()
    await pickCraft()
    next()
    await chooseKind()
    expect(await screen.findByRole('button', { name: 'Saturday, November 7, 2026, booked' })).toBeDisabled()
  })

  it('counts only booked times: "1 of 2 times still open"', async () => {
    // Sunday offers 1:00 and 3:30; only 1:00 is left.
    open()
    await toWhen()
    fireEvent.click(screen.getByRole('button', { name: 'Sunday, November 8, 2026' }))
    expect(screen.getByText('1 of 2 times still open')).toBeInTheDocument()
  })

  it('counts what the server says the day offers (it knows the owners’ café hours and closed days)', async () => {
    // A special café day on /admin took the 1:00 away: the server says Sunday offers one time, and it is open.
    answers['available-dates'] = { body: { data: { dates: [SUN], bookedDates: [], times: { [SUN]: [SUN_3] }, offered: { [SUN]: 1 } } } }
    open()
    await pickCraft()
    next()
    await pickDate('Sunday, November 8, 2026')
    expect(screen.queryByText(/times still open/)).toBeNull()
  })

  it('says nothing about scarcity when every time is open', async () => {
    // Sunday offers 1:00 and 3:30, and both are open.
    answers['available-dates'] = { body: { data: { dates: [SUN], bookedDates: [], times: { [SUN]: [SUN_1, SUN_3] } } } }
    open()
    await pickCraft()
    next()
    await chooseKind()
    fireEvent.click(await screen.findByRole('button', { name: 'Sunday, November 8, 2026' }))
    expect(screen.getByRole('button', { name: '1:00 PM' })).toBeInTheDocument()
    expect(screen.queryByText(/times still open/)).toBeNull()
  })

  it('says what is missing when Continue is tapped without a date or a time', async () => {
    open()
    await toWhen()
    next()
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a date to continue.')
    fireEvent.click(screen.getByRole('button', { name: 'Sunday, November 8, 2026' }))
    next()
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a start time to continue.')
  })

  it('states the booking window', async () => {
    open()
    await toWhen()
    expect(screen.getByText('We open dates 90 days ahead.')).toBeInTheDocument()
  })

  describe('planning something later', () => {
    async function toLater() {
      await toWhen()
      fireEvent.click(screen.getByRole('button', { name: 'Planning something later?' }))
    }

    it('is its own view: the date picker is not on screen with it', async () => {
      open()
      await toLater()
      expect(screen.getByLabelText('Email address')).toBeInTheDocument()
      expect(screen.queryByRole('group', { name: /^Dates in/ })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Saturday, November 7, 2026' })).toBeNull()
      expect(screen.queryByText('Choose a date')).toBeNull()
    })

    it('offers no Continue: there is nothing to continue to', async () => {
      open()
      await toLater()
      expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Back to open dates' })).toBeInTheDocument()
    })

    it('offers the months with dates past the booking window, starting with the one the window ends in', async () => {
      open()
      await toLater()
      const month = screen.getByLabelText('Month you have in mind') as HTMLSelectElement
      // The window ends 26 Dec 2026: the rest of December is still to come.
      expect(Array.from(month.options).map((o) => o.value).slice(0, 3)).toEqual(['2026-12', '2027-01', '2027-02'])
    })

    it('always names a month: there is no "not sure", because the month is what triggers the email', async () => {
      open()
      await toLater()
      const month = screen.getByLabelText('Month you have in mind') as HTMLSelectElement
      expect(month.value).toBe('2026-12')
      expect(Array.from(month.options).map((o) => o.value)).not.toContain('')
      expect(screen.queryByText('Not sure yet')).toBeNull()
    })

    it('goes back to the open dates, with a date chosen earlier still chosen', async () => {
      open()
      await toWhen()
      fireEvent.click(screen.getByRole('button', { name: 'Saturday, November 7, 2026' }))
      fireEvent.click(screen.getByRole('button', { name: '1:30 PM' }))
      fireEvent.click(screen.getByRole('button', { name: 'Planning something later?' }))

      // While asking about a later date, no time is shown as chosen.
      expect(screen.queryByText('Sat, Nov 7 · 1:30 PM CT')).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: 'Back to open dates' }))
      expect(screen.getByRole('button', { name: '1:30 PM' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByText('Sat, Nov 7 · 1:30 PM CT')).toBeInTheDocument()
      expect(screen.queryByLabelText('Email address')).toBeNull()
    })

    it('Back returns to the open dates, not to the craft step', async () => {
      open()
      await toLater()
      fireEvent.click(screen.getByRole('button', { name: /^←?\s*Back$/ }))
      expect(screen.getByRole('group', { name: 'Dates in November 2026' })).toBeInTheDocument()
      expect(screen.getByText('Date and time')).toBeInTheDocument()
    })

    it('is not offered twice: when every date is booked, that sign-up is the only one', async () => {
      answers['available-dates'] = { body: { data: { dates: [], bookedDates: [SAT], times: {} } } }
      open()
      await pickCraft()
      next()
      await screen.findByText(/Every party date in the next 90 days is booked/)
      expect(screen.queryByRole('button', { name: 'Planning something later?' })).toBeNull()
      expect(screen.getAllByLabelText('Email address')).toHaveLength(1)
    })
  })

  it('offers an email sign-up when every date is booked', async () => {
    answers['available-dates'] = { body: { data: { dates: [], bookedDates: [SAT], times: {} } } }
    open()
    await pickCraft()
    next()
    expect(await screen.findByText(/Every party date in the next 90 days is booked/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tell me when dates open' })).toBeInTheDocument()
  })

  it('says so plainly, with a way to try again, when the dates cannot be loaded', async () => {
    answers['available-dates'] = { status: 500, body: {} }
    open()
    await pickCraft()
    next()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('We couldn’t load this. Try again, or text us at (256) 464-1710.')
    answers['available-dates'] = { body: { data: { dates: [SAT], bookedDates: [], times: { [SAT]: [SAT_1] } } } }
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    await chooseKind()
    expect(await screen.findByRole('button', { name: 'Saturday, November 7, 2026' })).toBeInTheDocument()
  })

  it('skips the date step when a calendar link carried a time that is still open', async () => {
    open({ initialStart: SAT_1.startAt })
    await pickCraft()
    expect(await screen.findByText('Step 1 of 3')).toBeInTheDocument()
    next()
    expect(await screen.findByText('About how many guests?')).toBeInTheDocument()
  })

  it('keeps the date step, and explains, when the linked time has gone', async () => {
    // The linked 1:00 PM Sunday time has gone; 3:30 PM is what is left.
    answers.availability = { body: { data: { slots: [SUN_3] } } }
    open({ initialStart: SUN_1.startAt })
    await pickCraft()
    next()
    expect(await screen.findByText('That time isn’t open any more. These times are.')).toBeInTheDocument()
  })
})

describe('PartyModal — what you chose so far', () => {
  // 390px phones cut "Fri, Nov 13 · 4:30 PM C" mid-word when the chips were
  // forced onto one line. They now sit in a wrapping row (booking-panel.css),
  // each chip whole; only the craft name may end in "…".
  it('shows craft, time and guests as whole chips in a row that can wrap', async () => {
    open()
    await toPay()
    const time = screen.getByText('Sat, Nov 7 · 1:30 PM CT')
    const row = time.parentElement!
    expect(row).toHaveClass('summary-chips')
    expect(row.style.flexWrap).toBe('wrap')
    expect(Array.from(row.children).map((c) => c.textContent)).toEqual(['Bubble Letter Keychains', 'Sat, Nov 7 · 1:30 PM CT', 'About 10 guests'])
  })
})

describe('PartyModal — the price', () => {
  it('splits it into pay today, pay at the studio, and one estimated total', async () => {
    open()
    await toGuests()
    const summary = screen.getByRole('region', { name: 'Price summary' })
    expect(summary).toHaveTextContent('Pay today')
    expect(summary).toHaveTextContent('Studio fee, holds Sat, Nov 7 at 1:30 PM$300')
    expect(summary).toHaveTextContent('Pay at the studio')
    expect(summary).toHaveTextContent('Bubble Letter Keychains, about 10 guests × $20about $200')
    expect(summary).toHaveTextContent('Only for guests who come. Minimum 10 crafts.')
    expect(summary).toHaveTextContent('Estimated party total' + 'about $500')
  })

  it('follows the guest count', async () => {
    open()
    await toGuests()
    fireEvent.click(screen.getByRole('button', { name: '15' }))
    expect(screen.getByRole('region', { name: 'Price summary' })).toHaveTextContent('about $600')
    fireEvent.click(screen.getByRole('button', { name: 'More guests' }))
    expect(screen.getByRole('region', { name: 'Price summary' })).toHaveTextContent('about 16 guests × $20about $320')
  })

  it('never goes below 10 or above 35 guests', async () => {
    open()
    await toGuests()
    expect(screen.getByRole('button', { name: 'Fewer guests' })).toBeDisabled()
    for (let i = 0; i < 30; i++) fireEvent.click(screen.getByRole('button', { name: 'More guests' }))
    expect(screen.getByRole('button', { name: 'More guests' })).toBeDisabled()
    expect(screen.getByText('35 guests is the most the studio holds.')).toBeInTheDocument()
  })

  it('shows the same summary on the payment step, names the date on the button, and states the refund terms', async () => {
    open()
    await toPay()
    expect(screen.getByRole('region', { name: 'Price summary' })).toHaveTextContent('Estimated party total' + 'about $500')
    expect(await screen.findByRole('button', { name: 'Pay $300 and reserve Nov 7' })).toBeInTheDocument()
    // 7 Nov is 41 days away on 27 Sep: cash refund until 14 days before, 24 Oct.
    expect(screen.getByText('Full refund until Oct 24. After that, studio credit.')).toBeInTheDocument()
  })

  it('tells someone booking inside 14 days that the fee is credit only, before they pay', async () => {
    vi.setSystemTime(new Date('2026-10-30T17:00:00.000Z'))
    open()
    await toPay()
    expect(screen.getByText(/This date is less than 14 days away, so the \$300 is refundable as studio credit, not cash/)).toBeInTheDocument()
  })
})

describe('PartyModal — paying', () => {
  it('never greys out Pay for missing details: it marks each one and goes to the first', async () => {
    open()
    await toPay()
    const button = await screen.findByRole('button', { name: 'Pay $300 and reserve Nov 7' })
    expect(button).not.toBeDisabled()
    fireEvent.click(button)
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual([
      CONTACT_MESSAGES.firstName,
      CONTACT_MESSAGES.lastName,
      CONTACT_MESSAGES.emailMissing,
      CONTACT_MESSAGES.phone,
      'Tick the box to agree to the booking and cancellation policy.',
    ])
    expect(screen.getByLabelText('First name')).toHaveFocus()
    expect(requestsTo('book')).toHaveLength(0)
  })

  it('asks how they heard about us (optional), and sends the answer with the booking', async () => {
    open()
    await toPay()
    for (const [label, value] of [['First name', 'Ada'], ['Last name', 'Lovelace'], ['Email', 'ada@example.com'], ['Phone', '(256) 555-0123']] as const) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
    }
    fireEvent.click(screen.getByRole('checkbox'))
    expect(screen.getByText('(optional)', { selector: 'label span' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/How did you hear about us\?/), { target: { value: 'google-maps' } })
    fireEvent.click(screen.getByRole('button', { name: 'Pay $300 and reserve Nov 7' }))
    await waitFor(() => expect(requestsTo('book')).toHaveLength(1))
    expect(JSON.parse(requestsTo('book')[0][1].body).attribution).toMatchObject({ heard: 'google-maps' })
  })

  it('books without an answer to how they heard about us', async () => {
    open()
    await toPay()
    for (const [label, value] of [['First name', 'Ada'], ['Last name', 'Lovelace'], ['Email', 'ada@example.com'], ['Phone', '(256) 555-0123']] as const) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
    }
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Pay $300 and reserve Nov 7' }))
    await waitFor(() => expect(requestsTo('book')).toHaveLength(1))
    expect(JSON.parse(requestsTo('book')[0][1].body).attribution?.heard).toBeUndefined()
  })

  it('needs a phone number for a party', async () => {
    open()
    await toPay()
    expect(screen.getByLabelText('Phone')).toBeRequired()
    expect(screen.queryByLabelText('Phone (optional)')).toBeNull()
  })

  it('waits for the card field, and says that is what it is doing', async () => {
    paymentFormReady = false
    open()
    await toPay()
    expect(screen.getByRole('button', { name: 'Loading payment form…' })).toBeDisabled()
  })

  it('sends what was chosen, under one attempt ID, and never a price (only the total it showed, to be held to)', async () => {
    open()
    await toPay()
    await pay()
    await waitFor(() => expect(requestsTo('book')).toHaveLength(1))
    const body = JSON.parse(requestsTo('book')[0][1].body)
    expect(body).toMatchObject({
      startTime: SAT_1.startAt,
      packageId: 'pkg_whole',
      guests: 10,
      addOns: {},
      craftId: 'c-keys',
      customer: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', phone: '(256) 555-0123' },
      paymentToken: 'cnon:test-token',
      sourceKind: 'card',
    })
    expect(body.attemptId).toMatch(/^[0-9a-f-]{36}$/)
    // The server prices the party from the saved settings and the catalog; the shown total only pins it (I-2).
    expect(body.expectedTotalCents).toBe(30000)
    const { expectedTotalCents: _shown, ...rest } = body
    expect(JSON.stringify(rest)).not.toMatch(/cents|price|amount|durationMinutes|imageUrl/i)
    expect(body).not.toHaveProperty('craft')
    expect(body).not.toHaveProperty('people')
  })

  it('I-2: the price changed since it opened → says so plainly, reloads the prices, stays on the pay step', async () => {
    answers.book = { status: 409, body: { code: 'invalid', field: 'price', why: 'price_changed', newCents: 35000, oldCents: 30000, detail: 'The price changed since this opened. Nothing was charged or booked.' } }
    open()
    await toPay()
    const infoCalls = requestsTo('service-info').length
    await pay()
    expect(await screen.findByRole('alert')).toHaveTextContent('The price changed since this page opened, so nothing was charged or booked. The new total is on the button.')
    await waitFor(() => expect(requestsTo('service-info').length).toBe(infoCalls + 1))
    expect(screen.getByTestId('payment-form')).toBeInTheDocument()
  })

  it('shows a short gift card message as written, and stays on the pay step', async () => {
    const detail = 'That gift card has $25.00 on it — this booking is $300.00. Nothing was charged. Use a card instead.'
    answers.book = { status: 402, body: { code: 'gift_card_short', detail, balanceCents: 2500, totalCents: 30000 } }
    open()
    await toPay()
    await pay()
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
    expect(screen.getByTestId('payment-form')).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.com')
  })

  it('shows the sentence the server chose for a declined card, and keeps what was typed', async () => {
    answers.book = { status: 402, body: { code: 'card_declined', detail: 'Your card was declined, so we released the date. Nothing was charged. Try another card.' } }
    open()
    await toPay()
    await pay()
    expect(await screen.findByRole('alert')).toHaveTextContent('Your card was declined, so we released the date.')
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.com')
  })

  it('starts a new attempt after a declined card, and keeps the attempt while the outcome is unknown', async () => {
    answers.book = { status: 402, body: { code: 'card_declined', detail: 'declined' } }
    open()
    await toPay()
    await pay()
    await screen.findByRole('alert')
    answers.book = () => {
      throw new TypeError('Failed to fetch')
    }
    fireEvent.click(screen.getByRole('button', { name: 'Pay $300 and reserve Nov 7' }))
    await waitFor(() => expect(requestsTo('book')).toHaveLength(2))
    expect(await screen.findByRole('alert')).toHaveTextContent('We’re not sure that went through.')
    fireEvent.click(screen.getByRole('button', { name: 'Pay $300 and reserve Nov 7' }))
    await waitFor(() => expect(requestsTo('book')).toHaveLength(3))

    const ids = requestsTo('book').map(([, init]) => JSON.parse(init.body).attemptId)
    expect(ids[1]).not.toBe(ids[0]) // declined: that attempt is over
    expect(ids[2]).toBe(ids[1]) // unknown: same attempt, so the server can recognise it
  })

  it('never shows a technical message', async () => {
    answers.book = { status: 504, body: null }
    open()
    await toPay()
    await pay()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('We’re not sure that went through.')
    expect(alert).not.toHaveTextContent(/not charged|504|fetch|JSON/i)
  })

  it('takes them back to pick another time when theirs was just taken, with their details kept', async () => {
    answers.book = { status: 409, body: { code: 'slot_taken', detail: 'That time was just booked by someone else.' } }
    answers.availability = { body: { data: { slots: [SUN_3] } } }
    open()
    await toPay('Sunday, November 8, 2026', '1:00 PM')
    await pay('Nov 8')

    expect(await screen.findByText('That time was just booked by someone else. Nothing was charged. These are still open.')).toBeInTheDocument()
    expect(screen.getByText('Date and time')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '1:00 PM' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '3:30 PM' }))
    next()
    await screen.findByText('About how many guests?')
    next()
    await screen.findByTestId('payment-form')
    expect(screen.getByLabelText('First name')).toHaveValue('Ada')
    expect(screen.getByLabelText('Phone')).toHaveValue('(256) 555-0123')
  })

  it('brings the date step back when a calendar link had removed it', async () => {
    answers.book = { status: 409, body: { code: 'slot_taken', detail: 'taken' } }
    answers.availability = { body: { data: { slots: [SUN_1, SUN_3] } } }
    open({ initialStart: SUN_1.startAt })
    await pickCraft()
    await screen.findByText('Step 1 of 3')
    next()
    await screen.findByText('About how many guests?')
    next()
    await screen.findByTestId('payment-form')
    answers.availability = { body: { data: { slots: [SUN_3] } } }
    await pay('Nov 8')
    expect(await screen.findByText('Step 2 of 4')).toBeInTheDocument()
    expect(screen.getByText('Date and time')).toBeInTheDocument()
  })
})

describe('PartyModal — confirmation', () => {
  async function bookedScreen() {
    const result = open()
    await toPay()
    await pay()
    await screen.findByText('You’re booked')
    return result
  }

  it('says what was booked and what was paid', async () => {
    await bookedScreen()
    expect(screen.getByText(/party, \$300 studio fee paid/)).toHaveTextContent('Bubble Letter Keychains party, $300 studio fee paid.')
    expect(screen.getByText(/on its way/)).toHaveTextContent('ada@example.com')
  })

  it('tells the host what they need to turn up', async () => {
    await bookedScreen()
    expect(screen.getByText('Sat, Nov 7 · 1:30–3 PM')).toBeInTheDocument()
    expect(screen.getByText('Arrive up to 30 minutes early to set up.')).toBeInTheDocument()
    expect(screen.getByText(/525 Hughes Rd, Suite F, Madison, AL 35758/)).toBeInTheDocument()
    expect(screen.getByText(/Know your headcount closer to the day\? Text us so we can prep\./)).toHaveTextContent('You pay for who comes, with a minimum of 10.')
    // Final review I4: how to move or cancel, said as a request, with the policy for this date.
    expect(screen.getByText('Need to move or cancel?').parentElement).toHaveTextContent('Full refund until Oct 24. After that, studio credit. Ask from your party page, or text us, and we’ll sort it out with you.')
    expect(screen.getByRole('link', { name: '(256) 464-1710' })).toHaveAttribute('href', 'sms:2564641710')
  })

  it('links the party page, the agreement and the receipt', async () => {
    await bookedScreen()
    expect(screen.getByRole('link', { name: 'Open your party page' })).toHaveAttribute('href', expect.stringMatching(/\/party\/bk-1\?key=host-key$/))
    // It carries the host key: PostHog never records the click (S2-R9a).
    expect(screen.getByRole('link', { name: 'Open your party page' })).toHaveClass('ph-no-capture')
    expect(screen.getByRole('link', { name: 'Sign your participation agreement' })).toHaveAttribute('href', expect.stringContaining('bk-1'))
    expect(screen.getByRole('link', { name: 'View your receipt' })).toHaveAttribute('href', 'https://squareup.com/receipt/9')
  })

  it('never puts the host’s private link in the calendar entry', async () => {
    await bookedScreen()
    const google = decodeURIComponent(screen.getByRole('link', { name: 'Add to Google Calendar' }).getAttribute('href')!)
    expect(google).not.toContain('host-key')
    expect(google).toContain('20261107T193000Z/20261107T210000Z')
  })

  it('says the party page is being set up, never links to /book, when it could not be saved', async () => {
    answers.book = { body: { data: { bookingId: 'bk-1', hostToken: null, receiptUrl: null, totalCharged: 30000, emailSent: false } } }
    await bookedScreen()
    expect(screen.getByText(/Your party page is being set up\./)).toHaveTextContent('Text us at (256) 464-1710 and we’ll send you the link.')
    expect(screen.queryByRole('link', { name: 'Open your party page' })).toBeNull()
    expect(screen.getByText(/couldn’t send your confirmation email/)).toBeInTheDocument()
  })

  it('remembers the booking and tells the banner at once', async () => {
    const heard = vi.fn()
    window.addEventListener('hometown:recent-party', heard)
    await bookedScreen()
    expect(heard).toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem('hg:recent-party')!)).toMatchObject({ bookingId: 'bk-1', craftName: 'Bubble Letter Keychains' })
    window.removeEventListener('hometown:recent-party', heard)
  })

  it('carries the party name into the invitation', async () => {
    await bookedScreen()
    fireEvent.change(screen.getByLabelText('Party name for the invitation (optional)'), { target: { value: 'Team night' } })
    expect(JSON.parse(localStorage.getItem('hg:recent-party')!).title).toBe('Team night')
  })

  it('closes without asking once booked', async () => {
    const { onClose } = await bookedScreen()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('PartyModal — leaving', () => {
  it('closes without asking when only a craft has been picked', async () => {
    const { onClose } = open()
    await pickCraft()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('asks first once a date has been chosen', async () => {
    const { onClose } = open()
    await toWhen()
    fireEvent.click(screen.getByRole('button', { name: 'Saturday, November 7, 2026' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).not.toHaveBeenCalled()
    const prompt = screen.getByRole('alertdialog')
    expect(prompt).toHaveAccessibleName('Leave without booking?')
    fireEvent.click(within(prompt).getByRole('button', { name: 'Keep booking' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('does not count a date that arrived in a link as progress', async () => {
    const { onClose } = open({ initialDate: SAT })
    await pickCraft()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('PartyModal — when the panel cannot load', () => {
  it('says so plainly and offers to try again', async () => {
    answers['service-info'] = { status: 500, body: {} }
    open()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('We couldn’t load this. Try again, or text us at (256) 464-1710.')
    answers['service-info'] = { body: { data: serviceInfo } }
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Bubble Letter Keychains')).toBeInTheDocument()
  })
})

// ── Parties setup reaches /book ──────────────────────────────────────────────

/** The facts service-info sends: the config's Parties setup, changed as a test needs. */
function factsWith(change: (s: PartySettings) => void = () => {}, opts: { packageId?: string } = {}) {
  const s = configPartySettings()
  change(s)
  return publicPartyFacts(s, CONFIG_STUDIO_DAYS, new Date(), opts)
}
const addOn = (a: Partial<PartyAddOn> & Pick<PartyAddOn, 'id' | 'label' | 'priceCents'>): PartyAddOn => ({
  per: 'party', extraMinutes: 0, maxQty: 1, online: true, archived: false, ...a,
})
const pkgOf = (p: Partial<PartyPackage> & Pick<PartyPackage, 'id' | 'name' | 'priceCents'>): PartyPackage => ({
  minutes: 90, minGuests: 10, maxGuests: 30, defaultGuests: 10, quickPicks: [10, 15, 20, 25, 30], who: 'everyone', archived: false, ...p,
})
function serveFacts(facts: ReturnType<typeof factsWith>) {
  answers['service-info'] = { body: { data: { ...serviceInfo, facts } } }
}
const payButton = (label: string) => screen.findByRole('button', { name: label })
const bookBodies = () => requestsTo('book').map(([, init]) => JSON.parse(init.body))

describe('PartyModal — saved party settings', () => {
  it('with the config as the settings, shows the same steps, quick picks, guest limits and Pay label as today', async () => {
    serveFacts(factsWith())
    open()
    expect(await screen.findByText('Step 1 of 4')).toBeInTheDocument()
    await toGuests()
    expect(screen.getByText('Step 3 of 4')).toBeInTheDocument()
    expect(within(screen.getByRole('group', { name: /About how many guests/ })).getAllByRole('button').map((b) => b.textContent).slice(0, 5)).toEqual(['10', '15', '20', '25', '30'])
    expect(screen.getByRole('button', { name: 'Fewer guests' })).toBeDisabled()
    expect(screen.getByText('An estimate is fine. Parties are for 10 to 35 guests, and you pay for crafts at the studio for whoever comes.')).toBeInTheDocument()
    next()
    expect(await payButton('Pay $300 and reserve Nov 7')).toBeInTheDocument()
    expect(screen.getByText('Step 4 of 4')).toBeInTheDocument()
  })

  it('has no extras step when no add-on is offered online', async () => {
    serveFacts(factsWith((s) => { s.addOns = [addOn({ id: 'add_owner', label: 'Owner only', priceCents: 5000, online: false })] }))
    open()
    expect(await screen.findByText('Step 1 of 4')).toBeInTheDocument()
    await toPay()
    expect(screen.queryByText('Add extras?')).toBeNull()
  })

  it('an online add-on adds the extras step, and the Pay label includes it', async () => {
    serveFacts(factsWith((s) => { s.addOns = [addOn({ id: 'add_arch', label: 'Balloon arch', priceCents: 5000 })] }))
    open()
    expect(await screen.findByText('Step 1 of 5')).toBeInTheDocument()
    await toGuests()
    next()
    expect(await screen.findByText('Add extras?')).toBeInTheDocument()
    expect(screen.getByText('Extras')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Balloon arch/ }))
    expect(screen.getByRole('button', { name: /Balloon arch/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('region', { name: 'Price summary' })).toHaveTextContent('Balloon arch$50')
    next()
    await screen.findByTestId('payment-form')
    expect(await payButton('Pay $350 and reserve Nov 7')).toBeInTheDocument()
    await pay('Nov 7', '$350')
    await waitFor(() => expect(requestsTo('book')).toHaveLength(1))
    expect(bookBodies()[0].addOns).toEqual({ add_arch: 1 })
  })

  it('counts an extra offered several to a party, up to its most', async () => {
    serveFacts(factsWith((s) => { s.addOns = [addOn({ id: 'add_balloons', label: 'Balloon bunches', priceCents: 500, maxQty: 3 })] }))
    open()
    await toGuests()
    next()
    const more = await screen.findByRole('button', { name: 'More Balloon bunches' })
    for (let i = 0; i < 4; i++) fireEvent.click(more)
    expect(more).toBeDisabled()
    expect(screen.getByRole('region', { name: 'Price summary' })).toHaveTextContent('Balloon bunches × 3$15')
    fireEvent.click(screen.getByRole('button', { name: 'Fewer Balloon bunches' }))
    expect(screen.getByRole('region', { name: 'Price summary' })).toHaveTextContent('Balloon bunches × 2$10')
  })

  it('a per-guest add-on follows the guest count', async () => {
    serveFacts(factsWith((s) => { s.addOns = [addOn({ id: 'add_bags', label: 'Goodie bags', priceCents: 800, per: 'guest' })] }))
    open()
    await toGuests()
    next()
    fireEvent.click(await screen.findByRole('button', { name: /Goodie bags/ }))
    expect(screen.getByRole('region', { name: 'Price summary' })).toHaveTextContent('Goodie bags, 10 guests × $8$80')
    fireEvent.click(screen.getByRole('button', { name: /Back/ }))
    fireEvent.click(await screen.findByRole('button', { name: '15' }))
    next()
    expect(await screen.findByRole('region', { name: 'Price summary' })).toHaveTextContent('Goodie bags, 15 guests × $8$120')
    next()
    expect(await payButton('Pay $420 and reserve Nov 7')).toBeInTheDocument()
  })

  it('price change reaches the Pay button: a saved $350 package', async () => {
    serveFacts(factsWith((s) => { s.packages[0].priceCents = 35000 }))
    open()
    await toPay()
    expect(await payButton('Pay $350 and reserve Nov 7')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Price summary' })).toHaveTextContent('Studio fee, holds Sat, Nov 7 at 1:30 PM$350')
  })

  it('price change reaches the refund line: a saved $350 package inside 14 days', async () => {
    vi.setSystemTime(new Date('2026-10-30T17:00:00.000Z'))
    serveFacts(factsWith((s) => { s.packages[0].priceCents = 35000 }))
    open()
    await toPay()
    expect(screen.getByText(/so the \$350 is refundable as studio credit, not cash/)).toBeInTheDocument()
  })

  it('a 120-minute package changes the length copy, and asks for times for that package', async () => {
    serveFacts(factsWith((s) => { s.packages[0].minutes = 120 }))
    open()
    await toWhen()
    // The whole-studio package asks weekend or weeknight first; the weekend length follows the package.
    expect(screen.getByText('Weekend parties are 120 minutes. The whole studio, just your group.')).toBeInTheDocument()
    expect(JSON.parse(requestsTo('available-dates')[0][1].body)).toEqual({ packageId: 'pkg_whole' })
  })

  it('takes guest limits and quick picks from the package', async () => {
    serveFacts(factsWith((s) => { Object.assign(s.packages[0], { minGuests: 6, maxGuests: 12, defaultGuests: 8, quickPicks: [6, 8, 12] }) }))
    open()
    await toGuests()
    expect(screen.getByRole('button', { name: '8' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: '15' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '12' }))
    expect(screen.getByText('12 guests is the most the studio holds.')).toBeInTheDocument()
  })

  it('?package=pkg_test shows the test package, chosen, and books it by link', async () => {
    const test = pkgOf({ id: 'pkg_test', name: 'Test party', priceCents: 100, who: 'link' })
    serveFacts(factsWith((s) => { s.packages.push(test) }, { packageId: 'pkg_test' }))
    open({ linkPackageId: 'pkg_test' })
    await pickCraft()
    expect(String(requestsTo('service-info')[0][0])).toContain('package=pkg_test')
    expect(screen.getByText('Step 1 of 5')).toBeInTheDocument()
    next()
    expect(await screen.findByText('Choose your party')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Test party/ })).toHaveAttribute('aria-pressed', 'true')
    next()
    await pickDate('Saturday, November 7, 2026')
    fireEvent.click(await screen.findByRole('button', { name: '1:30 PM' }))
    next()
    await screen.findByText('About how many guests?')
    next()
    await screen.findByTestId('payment-form')
    expect(await payButton('Pay $1 and reserve Nov 7')).toBeInTheDocument()
    await pay('Nov 7', '$1')
    await waitFor(() => expect(requestsTo('book')).toHaveLength(1))
    expect(bookBodies()[0]).toMatchObject({ packageId: 'pkg_test', linkPackageId: 'pkg_test' })
  })

  it('offers no link-only package without its link', async () => {
    serveFacts(factsWith())
    open()
    await pickCraft()
    expect(screen.getByText('Step 1 of 4')).toBeInTheDocument()
    expect(String(requestsTo('service-info')[0][0])).not.toContain('package=')
  })

  it('says so before paying when the extra time no longer fits the chosen start', async () => {
    serveFacts(factsWith((s) => { s.addOns = [addOn({ id: 'add_time', label: 'Extra half hour', priceCents: 7500, extraMinutes: 30 })] }))
    answers.availability = { body: { data: { slots: [] } } }
    open()
    await toGuests()
    next()
    fireEvent.click(await screen.findByRole('button', { name: /Extra half hour/ }))
    next()
    expect(await screen.findByText(/doesn’t leave room for the extra time/)).toBeInTheDocument()
    expect(JSON.parse(requestsTo('availability')[0][1].body)).toMatchObject({ date: SAT, packageId: 'pkg_whole', addOns: { add_time: 1 } })
    expect(screen.queryByTestId('payment-form')).toBeNull()
  })
})

describe('PartyModal — attempt IDs', () => {
  async function payAgain(label = 'Pay $300 and reserve Nov 7') {
    const n = requestsTo('book').length
    fireEvent.click(await payButton(label))
    await waitFor(() => expect(requestsTo('book')).toHaveLength(n + 1))
    await screen.findByRole('alert')
  }

  it('after a 402 the next submit is a new attempt; after a 502 unknown outcome, the same one', async () => {
    answers.book = { status: 402, body: { code: 'card_declined', detail: 'Your card was declined, so we released the date. Nothing was charged. Try another card.' } }
    open()
    await toPay()
    await pay()
    await screen.findByRole('alert')
    answers.book = { status: 502, body: { code: 'unknown_outcome', detail: 'We’re not sure that went through.' } }
    await payAgain()
    await payAgain()
    const ids = bookBodies().map((b) => b.attemptId)
    expect(ids[1]).not.toBe(ids[0])
    expect(ids[2]).toBe(ids[1])
  })

  it('keeps the attempt after 409 in_progress (still finishing the last try)', async () => {
    answers.book = { status: 409, body: { code: 'in_progress', detail: 'We’re still finishing your last try. Give it a minute, then check your email before trying again.' } }
    open()
    await toPay()
    await pay()
    expect(await screen.findByRole('alert')).toHaveTextContent('We’re still finishing your last try.')
    await payAgain()
    const ids = bookBodies().map((b) => b.attemptId)
    expect(ids[1]).toBe(ids[0])
    // Not sent back to pick a time: the time is the try's own.
    expect(screen.getByTestId('payment-form')).toBeInTheDocument()
  })

  it('starts a new attempt after "Something changed" (503 unavailable)', async () => {
    answers.book = { status: 503, body: { code: 'unavailable', detail: 'Something changed. Nothing was charged. Please try again.' } }
    open()
    await toPay()
    await pay()
    expect(await screen.findByRole('alert')).toHaveTextContent('Something changed. Nothing was charged. Please try again.')
    await payAgain()
    const ids = bookBodies().map((b) => b.attemptId)
    expect(ids[1]).not.toBe(ids[0])
  })

  it('starts a new attempt when the extras change after an unclear try', async () => {
    serveFacts(factsWith((s) => { s.addOns = [addOn({ id: 'add_arch', label: 'Balloon arch', priceCents: 5000 })] }))
    answers.book = { status: 502, body: { code: 'unknown_outcome', detail: 'We’re not sure that went through.' } }
    open()
    await toGuests()
    next()
    await screen.findByText('Add extras?')
    next()
    await screen.findByTestId('payment-form')
    await pay()
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: /Back/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Balloon arch/ }))
    next()
    await screen.findByTestId('payment-form')
    await payAgain('Pay $350 and reserve Nov 7')
    const ids = bookBodies().map((b) => b.attemptId)
    expect(ids[1]).not.toBe(ids[0])
  })

  it('starts a new attempt when the package changes after an unclear try', async () => {
    serveFacts(factsWith((s) => { s.packages.push(pkgOf({ id: 'pkg_table', name: 'Table party', priceCents: 15000 })) }))
    answers.book = { status: 502, body: { code: 'unknown_outcome', detail: 'We’re not sure that went through.' } }
    open()
    await pickCraft()
    next()
    expect(await screen.findByText('Choose your party')).toBeInTheDocument()
    next()
    await pickDate('Saturday, November 7, 2026')
    fireEvent.click(await screen.findByRole('button', { name: '1:30 PM' }))
    next()
    await screen.findByText('About how many guests?')
    next()
    await screen.findByTestId('payment-form')
    await pay()
    await screen.findByRole('alert')
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: /Back/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Table party/ }))
    next()
    fireEvent.click(await screen.findByRole('button', { name: '1:30 PM' }))
    next()
    await screen.findByText('About how many guests?')
    next()
    await screen.findByTestId('payment-form')
    await payAgain('Pay $150 and reserve Nov 7')
    const bodies = bookBodies()
    expect(bodies[1].packageId).toBe('pkg_table')
    expect(bodies[1].attemptId).not.toBe(bodies[0].attemptId)
  })
})

describe('PartyModal — fix round 1', () => {
  const twoPackages = () =>
    factsWith((s) => { s.packages.push(pkgOf({ id: 'pkg_table', name: 'Table party', priceCents: 20000, minutes: 120, minGuests: 6, maxGuests: 12, defaultGuests: 8, quickPicks: [6, 8, 12] })) })
  const long = (iso: string) => ({ startAt: iso, endAt: new Date(Date.parse(iso) + 120 * 60_000).toISOString(), durationMinutes: 120 })

  async function toPackage() {
    await pickCraft()
    next()
    await screen.findByText('Choose your party')
  }

  it('a package of another length drops the old times, asks for the new ones, and ends the party at the new length', async () => {
    serveFacts(twoPackages())
    open()
    await toPackage()
    next()
    await pickDate('Sunday, November 8, 2026')
    fireEvent.click(screen.getByRole('button', { name: '1:00 PM' }))
    fireEvent.click(screen.getByRole('button', { name: /Back/ }))
    answers.availability = { body: { data: { slots: [long(SUN_1.startAt)] } } }
    fireEvent.click(await screen.findByRole('button', { name: /Table party/ }))
    await waitFor(() => expect(requestsTo('availability')).toHaveLength(1))
    expect(JSON.parse(requestsTo('availability')[0][1].body)).toEqual({ date: SUN, packageId: 'pkg_table' })
    next()
    // The date stays; its times are the new package's; no time is chosen.
    expect(await screen.findByRole('button', { name: '1:00 PM' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('button', { name: '3:30 PM' })).toBeNull()
    expect(screen.getByText('This package is 120 minutes.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '1:00 PM' }))
    next()
    await screen.findByText('About how many guests?')
    // 10 guests fits 6 to 12: kept.
    expect(screen.getByText('About how many guests?').parentElement).toHaveTextContent('10')
    next()
    await screen.findByTestId('payment-form')
    await pay('Nov 8', '$200')
    await screen.findByText('You’re booked')
    expect(screen.getByText('Sun, Nov 8 · 1–3 PM')).toBeInTheDocument()
  })

  it('moves a guest count the new package can’t hold, and says so', async () => {
    serveFacts(twoPackages())
    open()
    await toPackage()
    next()
    await pickDate('Saturday, November 7, 2026')
    fireEvent.click(screen.getByRole('button', { name: '1:30 PM' }))
    next()
    fireEvent.click(await screen.findByRole('button', { name: '20' }))
    fireEvent.click(screen.getByRole('button', { name: /Back/ }))
    fireEvent.click(screen.getByRole('button', { name: /Back/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Table party/ }))
    expect(screen.getByRole('status')).toHaveTextContent('Changed to 12 guests, the most this package holds.')
    next()
    answers.availability = { body: { data: { slots: [long(SAT_1.startAt)] } } }
    fireEvent.click(await screen.findByRole('button', { name: '1:30 PM' }))
    next()
    expect(await screen.findByText('Changed to 12 guests, the most this package holds.')).toBeInTheDocument()
    expect(screen.getByText('12 guests is the most this package holds.')).toBeInTheDocument()
  })

  it('with a time fixed by a link, extra time that doesn’t fit is shown, not offered, and nothing dead-ends', async () => {
    serveFacts(factsWith((s) => {
      s.addOns = [
        addOn({ id: 'add_time', label: 'Extra half hour', priceCents: 7500, extraMinutes: 30 }),
        addOn({ id: 'add_arch', label: 'Balloon arch', priceCents: 5000 }),
      ]
    }))
    answers.availability = { body: { data: { slots: [SAT_1] } } }
    open({ initialStart: SAT_1.startAt })
    await pickCraft()
    await screen.findByText('Step 1 of 4')
    answers.availability = { body: { data: { slots: [] } } }
    next()
    await screen.findByText('About how many guests?')
    next()
    const time = await screen.findByRole('button', { name: /Extra half hour/ })
    await waitFor(() => expect(time).toBeDisabled())
    expect(time).toHaveTextContent('Doesn’t fit this time')
    expect(screen.getByRole('button', { name: /Balloon arch/ })).not.toBeDisabled()
    next()
    expect(await screen.findByTestId('payment-form')).toBeInTheDocument()
    expect(screen.queryByText(/Go back and pick an earlier time/)).toBeNull()
  })

  it('back on the date step after adding extra time, offers only the starts that fit the whole party', async () => {
    serveFacts(factsWith((s) => { s.addOns = [addOn({ id: 'add_time', label: 'Extra half hour', priceCents: 7500, extraMinutes: 30 })] }))
    answers['available-dates'] = { body: { data: { dates: [SUN], bookedDates: [], times: { [SUN]: [SUN_1, SUN_3] } } } }
    answers.availability = { body: { data: { slots: [SUN_1] } } }
    open()
    await pickCraft()
    next()
    await pickDate('Sunday, November 8, 2026')
    fireEvent.click(screen.getByRole('button', { name: '3:30 PM' }))
    next()
    await screen.findByText('About how many guests?')
    next()
    fireEvent.click(await screen.findByRole('button', { name: /Extra half hour/ }))
    next()
    expect(await screen.findByText(/Go back and pick an earlier time/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Back/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Back/ }))
    await screen.findByText('Choose a date')
    await waitFor(() => expect(screen.queryByRole('button', { name: '3:30 PM' })).toBeNull())
    expect(screen.getByRole('button', { name: '1:00 PM' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('a per-guest extra offered several to a guest reads "N each"', async () => {
    serveFacts(factsWith((s) => { s.addOns = [addOn({ id: 'add_bags', label: 'Goodie bags', priceCents: 800, per: 'guest', maxQty: 2 })] }))
    open()
    await toGuests()
    next()
    fireEvent.click(await screen.findByRole('button', { name: 'More Goodie bags' }))
    fireEvent.click(screen.getByRole('button', { name: 'More Goodie bags' }))
    expect(screen.getByText('2 each')).toBeInTheDocument()
  })

  it('with one package, keeps today’s words', async () => {
    serveFacts(factsWith())
    open()
    await toWhen()
    expect(screen.getByText('Weekend parties are 90 minutes. The whole studio, just your group.')).toBeInTheDocument()
  })
})

describe('PartyModal — leaving during payment can never charge twice (final review C2)', () => {
  it('while paying, × says the payment is going through and the panel stays open', async () => {
    let answer!: (v: unknown) => void
    answers.book = () => new Promise((resolve) => { answer = resolve }) as never
    const { onClose } = open()
    await toPay()
    await pay()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Processing…' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('alertdialog', { name: 'Your payment is going through' })).toHaveTextContent('Stay on this page.')
    expect(onClose).not.toHaveBeenCalled()
    answer({ ok: true, status: 200, json: async () => ({ data: { bookingId: 'bk-1', hostToken: 'host-key', receiptUrl: null, totalCharged: 30000, emailSent: true } }) })
    await screen.findByText('You’re booked')
  })

  it('reopened after an unclear answer, the same party sends the same attempt id, with a note to check email first', async () => {
    answers.book = () => {
      throw new TypeError('Failed to fetch')
    }
    open()
    await toPay()
    await pay()
    expect(await screen.findByRole('alert')).toHaveTextContent('We’re not sure that went through.')
    cleanupRender()
    answers.book = { body: { data: { bookingId: 'bk-1', hostToken: 'host-key', receiptUrl: null, totalCharged: 30000, emailSent: true, replayed: true } } }
    open()
    await toPay()
    expect(screen.getByTestId('earlier-pending')).toHaveTextContent('may still be going through')
    await pay()
    await screen.findByText('You’re booked')
    const ids = requestsTo('book').map(([, init]) => JSON.parse(init.body).attemptId)
    expect(ids).toHaveLength(2)
    expect(ids[1]).toBe(ids[0])
  })

  it('a "slow down" (429) keeps the attempt', async () => {
    answers.book = { status: 429, body: { code: 'unavailable', detail: 'That’s a lot of tries in a row. Give it a minute, then try again.' } }
    open()
    await toPay()
    await pay()
    await screen.findByText(/a lot of tries/)
    answers.book = { body: { data: { bookingId: 'bk-1', hostToken: 'host-key', receiptUrl: null, totalCharged: 30000, emailSent: true } } }
    fireEvent.click(screen.getByRole('button', { name: 'Pay $300 and reserve Nov 7' }))
    await screen.findByText('You’re booked')
    const ids = requestsTo('book').map(([, init]) => JSON.parse(init.body).attemptId)
    expect(ids[1]).toBe(ids[0])
  })

  it('booked another party minutes ago: nothing charged, they choose to book this one too', async () => {
    answers.book = { status: 409, body: { code: 'recent_booking', detail: 'You booked a party for Sun, Nov 8 · 1:00 PM CT a few minutes ago. Check your email for the confirmation. Nothing was charged this time. Book this one too only if you meant to.' } }
    open()
    await toPay()
    await pay()
    expect(await screen.findByTestId('recent-booking')).toHaveTextContent('a few minutes ago')
    answers.book = { body: { data: { bookingId: 'bk-2', hostToken: 'host-key', receiptUrl: null, totalCharged: 30000, emailSent: true } } }
    fireEvent.click(screen.getByRole('button', { name: 'Yes, book this party too' }))
    await screen.findByText('You’re booked')
    const bodies = requestsTo('book').map(([, init]) => JSON.parse(init.body))
    expect(bodies[0].confirmRepeat).toBeUndefined()
    expect(bodies[1].confirmRepeat).toBe(true)
  })
})
