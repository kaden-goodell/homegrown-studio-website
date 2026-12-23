import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import CraftMenu from '@components/open-studio/CraftMenu'

const craft = (name: string, extra: object = {}) => ({ id: name, name, perHeadCents: 2000, perHeadMaxCents: 2000, description: 'x', ...extra })

describe('CraftMenu (Craft Café)', () => {
  beforeEach(() => vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false })))
  afterEach(() => vi.unstubAllGlobals())
  it('leaves "Parties Only" crafts off the café menu', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: { crafts: [craft('Keychain Bar'), craft('Patch & Personalize', { partyOnly: true })] } }) })))
    render(<CraftMenu />)
    expect(await screen.findByText('Keychain Bar')).toBeTruthy()
    expect(screen.queryByText('Patch & Personalize')).toBeNull()
  })

  it('shows no prices (café crafts are priced at the counter)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: { crafts: [craft('Keychain Bar'), craft('Junk Journaling', { perHeadCents: 1500, perHeadMaxCents: 3000 })] } }) })))
    const { container } = render(<CraftMenu />)
    await screen.findByText('Keychain Bar')
    expect(container.textContent).not.toMatch(/\$\d/)
  })

  it('opens a card in a pop-up with the whole description, and closes it', async () => {
    const long = 'Cover a denim notebook in patches you pick from the bar. ' + 'More words. '.repeat(30) + 'The very end.'
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: { crafts: [craft('Patch Notebook', { description: long, imageUrl: '/x.jpg' })] } }) })))
    render(<CraftMenu />)
    fireEvent.click(await screen.findByRole('button', { name: 'Patch Notebook: read more' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/The very end\./)).toBeTruthy()
    expect(within(dialog).getByRole('img', { name: 'Patch Notebook' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('opens from the keyboard too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: { crafts: [craft('Keychain Bar')] } }) })))
    render(<CraftMenu />)
    fireEvent.keyDown(await screen.findByRole('button', { name: 'Keychain Bar: read more' }), { key: 'Enter' })
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })
})
