import { OPENING_DATE, GRAND_OPENING_DATE } from './opening'
import { SITE_URL } from './site-url'
import { kitsEnabledFor, serverEnv } from './kits-preview'
import { STUDIO_HOURS, CAFE_HOURS, formatHours, formatCafeHours } from './hours'

export interface SiteConfig {
  name: string
  tagline: string
  logo: string
  logoOnDark: string
  /** Canonical site origin, no trailing slash (e.g. for building absolute
   *  links in texts/emails/print pages). */
  url: string
  contactEmail: string
  /** Owners who get an immediate copy of every incident report (HOM-215).
   *  Catherine's address is her Workspace login, assumed from the 9/27/2026
   *  rebrand domain switch — verify with Kaden if a send bounces. */
  ownerEmails: string[]
  /** Who gets the monthly tax split (src/lib/tax-report.ts). */
  taxReportEmails: string[]
  contactPhone: string
  address: {
    street: string
    city: string
    state: string
    zip: string
  }
  theme: {
    colors: {
      primary: string
      secondary: string
      accent: string
      background: string
      text: string
      muted: string
    }
    fonts: {
      heading: string
      body: string
    }
    borderRadius: 'none' | 'sm' | 'md' | 'lg' | 'full'
    textures: {
      background: 'linen' | 'paper' | 'clean' | 'none'
      cards: 'soft-shadow' | 'bordered' | 'flat'
    }
    animations: {
      particles: boolean
      fadeIn: boolean
      hoverEffects: 'lift' | 'glow' | 'none'
    }
    style: 'organic' | 'minimal' | 'bold'
  }
  features: {
    workshops: boolean
    parties: {
      enabled: boolean
      types: EventTypeConfig[]
    }
    kits: {
      enabled: boolean
    }
    programs: {
      enabled: boolean
      types: ProgramConfig[]
    }
    newsletter: boolean
    gallery: boolean
  }
  eventTypes: EventTypeConfig[]
  providers: {
    booking: { type: 'square' | 'mock'; config: SquareConfig | Record<string, never> }
    payment: { type: 'square' | 'mock'; config: SquareConfig | Record<string, never> }
    catalog: { type: 'square' | 'mock'; config: SquareConfig | Record<string, never> }
    capacity: { type: 'square-internal' | 'none'; config?: SquareInternalConfig }
    customer: { type: 'square' | 'mock'; config: SquareConfig | Record<string, never> }
    notification: { type: 'slack'; config: SlackConfig }
  }
  analytics: {
    provider: 'posthog' | 'plausible' | 'ga4' | 'none'
    config: Record<string, string>
  }
  testimonials?: {
    heading?: string
    items: { quote: string; name: string; detail: string }[]
  }
  nav?: NavItem[]
  /**
   * Walk-in hours, displayed in footer / Craft Café / homepage. Until walk-ins
   * start (OPEN_STUDIO_START_DATE) the door opens only for booked workshops
   * and parties (Kaden, 27 Sep 2026), so they are labelled "Walk-in hours from
   * December" and the copy points to the calendar. They must cover every
   * scheduled workshop.
   */
  hours: { days: string; time: string }[]
  cafeHours: { days: string; time: string }[]
  /** The day the doors open (ISO). */
  openingDate: string
  /** The grand opening celebration (ISO): the homepage banner and the calendar marker. */
  grandOpeningDate: string
  /** Header call-to-action button (rendered as a pill, not a text link). */
  navCta: { label: string; href: string }
  /** From header for transactional email (see `@lib/email`) — always set below;
   *  not optional, since every caller (sendEmail) relies on it being present. */
  email: {
    fromAddress: string
    fromName: string
  }
}

export interface ProgramSessionConfig {
  id: string
  name: string
  startDate: string
  endDate: string
  catalogVariationId?: string
}

export interface ProgramConfig {
  id: string
  name: string
  description: string
  image?: string
  enrollmentType: 'per-session' | 'full'
  pricePerHead: number
  maxCapacity: number
  ageRange?: { min: number; max: number }
  schedule: {
    days: string
    time: string
    totalHours: number
  }
  sessions: ProgramSessionConfig[]
  catalogItemId?: string
  programDates: string
}

export interface EventTypeConfig {
  id: string
  name: string
  description: string
  icon?: string
  flow: 'booking' | 'quote'
  baseCapacity?: number
  duration: number
  allowAddOns: boolean
  allowExtraGuests: boolean
  extraGuestPrice?: number
  maxCapacity?: number
  basePrice?: number
  catalogItemId?: string
  catalogCategory?: string
}

export interface SquareConfig {
  accessToken: string
  environment: 'sandbox' | 'production'
  locationId: string
  applicationId: string
  /** Square category our own classes' POS items go in ('' until set up). */
  classesCategoryId?: string
  /** The 9% catalog tax put on taxable classes ('' until set up). */
  classTaxId?: string
}

export interface SquareInternalConfig {
  unitToken: string
}

export interface SlackConfig {
  webhookUrl: string
  channel?: string
}

export interface NavItem {
  label: string
  /** A page. A group (with `children`) has none: its label opens the list. */
  href?: string
  icon?: string
  /** One short line under the label in a group's list. */
  note?: string
  children?: NavItem[]
}

// Vite/Astro loads .env into import.meta.env for server-side code;
// process.env is available in production runtimes (Netlify) and scripts.
const env = typeof import.meta !== 'undefined' && (import.meta as any).env
  ? (import.meta as any).env
  : typeof process !== 'undefined' ? process.env : {}

const providerMode = env.PROVIDER_MODE || 'mock'

// Never let demo copy/data ship: a production BUILD without an explicit
// PROVIDER_MODE is a deploy misconfiguration, not a fallback.
// ALLOW_MOCK_PROVIDER=1 is the local escape hatch for `npm run build` without
// Square creds — never set it in Netlify.
// Server-only guard: in a browser bundle PROVIDER_MODE is always invisible
// (server env), so throwing there would kill island hydration, not catch a
// misconfig. Client components must not import this module anyway — use a
// client-safe config module (see class-booking.config.ts).
if (typeof window === 'undefined' && env.PROD && providerMode === 'mock' && !env.ALLOW_MOCK_PROVIDER) {
  throw new Error('PROVIDER_MODE is unset/mock in a production build — set PROVIDER_MODE=square in the Netlify environment (or ALLOW_MOCK_PROVIDER=1 for a local build).')
}

const isSquare = providerMode === 'square'

const squareConfig: SquareConfig | Record<string, never> = isSquare
  ? {
      accessToken: env.SQUARE_ACCESS_TOKEN || '',
      environment: (env.SQUARE_ENVIRONMENT as 'sandbox' | 'production') || 'sandbox',
      locationId: env.SQUARE_LOCATION_ID || '',
      applicationId: env.SQUARE_APPLICATION_ID || '',
      classesCategoryId: env.SQUARE_CLASSES_CATEGORY_ID || '',
      classTaxId: env.SQUARE_CLASS_TAX_ID || '',
    }
  : {}

const partyTypes: EventTypeConfig[] = [
  {
    id: 'party',
    name: 'Private Party',
    description: 'The whole studio for your group — pick a craft, pick a date, and make something together.',
    icon: 'sparkles',
    flow: 'booking',
    baseCapacity: 10,
    duration: 90,
    allowAddOns: false,
    allowExtraGuests: true,
    extraGuestPrice: 0, // crafts are per-head, settled at the studio
    maxCapacity: 30,
    basePrice: 30000, // $300 flat studio fee — must match partyConfig.basePriceCents
    catalogItemId: 'ZMSLASCRBGJ7JE3MJVOVJUSA',
    catalogCategory: 'party',
  },
]

export const siteConfig: SiteConfig = {
  name: 'Hometown Studio',
  tagline: 'Create. Celebrate. Connect.',
  logo: '/images/logo.png',
  /** White version, for dark backgrounds (the footer). */
  logoOnDark: '/images/logo-white.png',
  url: SITE_URL,
  contactEmail: 'contact@ourhometownstudio.com', // real Workspace alias; hello@ does not exist
  ownerEmails: ['kaden@ourhometownstudio.com', 'catherine@ourhometownstudio.com'],
  // Both owners (stopgap, G5): never one mailbox. More › Notifications overrides it.
  taxReportEmails: ['kaden@ourhometownstudio.com', 'catherine@ourhometownstudio.com'],
  contactPhone: '(256) 464-1710',
  address: {
    street: '525 Hughes Rd, Suite F',
    city: 'Madison',
    state: 'AL',
    zip: '35758',
  },
  // Edit the hours in ./hours.ts; this is the display form of that list.
  hours: formatHours(STUDIO_HOURS),
  /** Craft Café walk-in hours (Saturday mornings) — what "walk-in hours" means on the site. */
  cafeHours: formatCafeHours(CAFE_HOURS),
  openingDate: OPENING_DATE,
  grandOpeningDate: GRAND_OPENING_DATE,
  theme: {
    // These six override the matching tokens in src/styles/global.css (the
    // layouts inject them). Craft colours and button tokens live in global.css.
    // Before the Sept 2026 restyle: primary #96705B, text #374151, muted #6b7280.
    // If you change `primary`, change --color-primary-rgb in global.css to match.
    colors: {
      primary: '#7a4a2e',
      secondary: '#c4a882',
      accent: '#d4a574',
      background: '#faf8f5',
      text: '#4a403a',
      muted: '#6f635b',
    },
    fonts: {
      heading: 'Playfair Display',
      body: 'Inter',
    },
    borderRadius: 'md',
    textures: {
      background: 'linen',
      cards: 'soft-shadow',
    },
    animations: {
      particles: true,
      fadeIn: true,
      hoverEffects: 'lift',
    },
    style: 'organic',
  },
  features: {
    workshops: true,
    parties: {
      enabled: true,
      types: partyTypes,
    },
    kits: {
      // Paused for the pre-booking launch (2026-07-18) — core flows first.
      // Flip back on with the photos deploy once parties/workshops are proven live.
      // A namespaced sandbox preview can show them with KITS_ENABLED_PREVIEW=on (never production).
      enabled: kitsEnabledFor(false, serverEnv()),
    },
    programs: {
      enabled: false,
      types: [
        {
          id: 'summer-camp',
          name: 'Summer Art Camp',
          description:
            'A week of creative exploration — painting, pottery, mixed media, and more. Kids build skills and confidence while making friends in a supportive studio environment.',
          enrollmentType: 'per-session',
          pricePerHead: 22500,
          maxCapacity: 12,
          ageRange: { min: 6, max: 12 },
          schedule: {
            days: 'Mon–Thu',
            time: '9:00 AM – 12:30 PM',
            totalHours: 3.5,
          },
          sessions: [
            { id: 'summer-wk1', name: 'Week 1', startDate: '2026-06-08', endDate: '2026-06-11' },
            { id: 'summer-wk2', name: 'Week 2', startDate: '2026-06-15', endDate: '2026-06-18' },
            { id: 'summer-wk3', name: 'Week 3', startDate: '2026-06-22', endDate: '2026-06-25' },
            { id: 'summer-wk4', name: 'Week 4', startDate: '2026-06-29', endDate: '2026-07-02' },
          ],
          programDates: '',
        },
        {
          id: 'homeschool-spring',
          name: 'Homeschool Studio Days',
          description:
            'A full semester of weekly art enrichment for homeschool families. Each Thursday brings a new medium and project — from watercolor to weaving.',
          enrollmentType: 'full',
          pricePerHead: 45000,
          maxCapacity: 10,
          ageRange: { min: 5, max: 14 },
          schedule: {
            days: 'Every Thursday',
            time: '10:00 AM – 1:00 PM',
            totalHours: 3,
          },
          sessions: [
            {
              id: 'homeschool-spring-26',
              name: 'Spring 2026 Semester',
              startDate: '2026-03-05',
              endDate: '2026-05-21',
            },
          ],
          programDates: '',
        },
        {
          id: 'winter-break-camp',
          name: 'Winter Break Camp',
          description:
            'Creative fun while school is out. Kids stay busy with holiday crafts, ceramics, and collaborative art projects.',
          enrollmentType: 'per-session',
          pricePerHead: 17500,
          maxCapacity: 12,
          ageRange: { min: 5, max: 12 },
          schedule: {
            days: 'Mon–Fri',
            time: '9:00 AM – 12:00 PM',
            totalHours: 3,
          },
          sessions: [
            { id: 'winter-wk1', name: 'Week 1', startDate: '2026-12-21', endDate: '2026-12-24' },
            { id: 'winter-wk2', name: 'Week 2', startDate: '2026-12-28', endDate: '2026-12-31' },
          ],
          programDates: '',
        },
      ],
    },
    newsletter: true,
    gallery: false,
  },
  eventTypes: [
    ...partyTypes,
    {
      id: 'corporate',
      name: 'Corporate Event',
      description: 'Custom team-building craft experiences for corporate groups',
      icon: 'briefcase',
      flow: 'quote',
      baseCapacity: 30,
      duration: 180,
      allowAddOns: true,
      allowExtraGuests: true,
      catalogItemId: undefined,
    },
  ],
  providers: {
    booking: { type: isSquare ? 'square' : 'mock', config: squareConfig },
    payment: { type: isSquare ? 'square' : 'mock', config: squareConfig },
    catalog: { type: isSquare ? 'square' : 'mock', config: squareConfig },
    capacity: {
      type: isSquare ? 'square-internal' : 'none',
      ...(isSquare && {
        config: {
          unitToken: env.SQUARE_UNIT_TOKEN || '',
        },
      }),
    },
    customer: { type: isSquare ? 'square' : 'mock', config: squareConfig },
    notification: {
      type: 'slack',
      config: {
        webhookUrl: env.SLACK_WEBHOOK_URL || '',
        channel: '#bookings',
      },
    },
  },
  analytics: {
    provider: 'posthog',
    config: {
      apiKey: env.PUBLIC_POSTHOG_PROJECT_TOKEN || '',
      host: env.PUBLIC_POSTHOG_HOST || '',
    },
  },
  testimonials: {
    heading: 'What Our Guests Say',
    items: [],
  },
  email: {
    fromAddress: 'contact@ourhometownstudio.com', // From header; must be a verified Gmail "Send mail as" alias of GMAIL_USER
    fromName: 'Hometown Studio',
  },
  // Two groups keep the row short (Kaden picked this 17 Oct 2026). Take Home
  // Kits shows only while kits are live (see @lib/nav).
  nav: [
    {
      label: 'Parties & Events',
      children: [
        { label: 'Parties', href: '/book', note: 'Our weekend times. Book online in minutes.' },
        { label: 'Private Events', href: '/private-events', note: 'Your day and time, at the studio or your place.' },
        { label: 'Take Home Kits', href: '/kits' },
      ],
    },
    { label: 'Workshops', href: '/workshops' },
    { label: 'Craft Café', href: '/craft-cafe' },
    {
      // Gift Cards joins Shop (Kaden, 23 Dec 2026). Stays even while /shop is hidden.
      label: 'Shop',
      children: [
        { label: 'Photo Magnets', href: '/shop' },
        { label: 'Gift Cards', href: '/gift-cards' },
      ],
    },
    { label: 'Calendar', href: '/calendar' },
    {
      label: 'About',
      children: [
        { label: 'Our Story', href: '/about' },
        { label: 'Teach a Class', href: '/teach' },
        { label: 'Contact', href: '/contact' },
      ],
    },
  ],
  navCta: { label: 'Book a Party', href: '/book' },
}

export function validateConfig(config: SiteConfig): void {
  if (!config.name) {
    throw new Error('name is required')
  }
}

/**
 * Square's published buyer-facing class-booking widget app ID. Required by
 * the buyer `class_bookings` API to accept Web Payments SDK tokens — the
 * merchant app ID is rejected (see square-class-bookings memory).
 * Used by WorkshopBookingModal and the reservations PaymentStep.
 * Set unconditionally so mock/dev mode still passes it to PaymentForm.
 */
export { CLASS_BOOKING_APP_ID } from './class-booking.config'
