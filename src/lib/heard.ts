/**
 * "How did you hear about us?" on every booking (growth plan, Kaden 16 Dec
 * 2026). It checks what Meta and Google claim against what customers say.
 * Stored on the booking's attribution and sent to analytics as `heard`.
 * Browser-safe.
 */
export const HEARD_OPTIONS = [
  ['instagram', 'Instagram'],
  ['facebook', 'Facebook'],
  ['facebook-group', 'A Facebook group'],
  ['google-search', 'Google search'],
  ['google-maps', 'Google Maps'],
  ['friend', 'A friend or a party I went to'],
  ['been-before', 'I’ve been here before'],
  ['all-things-madison', 'All Things Madison'],
  ['creator', 'A local creator or blog'],
  ['flyer', 'A flyer, postcard or sign'],
  ['school-church', 'School or church'],
  ['other', 'Something else'],
] as const

export type Heard = (typeof HEARD_OPTIONS)[number][0]

const KEYS = new Set<string>(HEARD_OPTIONS.map(([k]) => k))

export const isHeard = (v: unknown): v is Heard => typeof v === 'string' && KEYS.has(v)

export const HEARD_LABEL = 'How did you hear about us?'
export const HEARD_MISSING = 'Pick how you heard about us.'
