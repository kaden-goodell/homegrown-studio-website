# Old Square booking fallback (removed 16 Dec 2026)

From 16 Nov to 16 Dec 2026, /admin › More › Online booking had a *Runs on* choice
that could send new party and class bookings back to the old Square booking
(Square Appointments for parties, Square's classes list for classes). Production
had both on the new booking system, and Kaden approved removing it early
(16 Dec 2026: "remove the old code. If we need we can go back in history in git.").

Removed in the commit `chore(booking): remove the old Square booking fallback`
(`git log --grep "remove the old Square booking fallback"`); git history has the
code, its tests and the old version of this note.

- Everything books on the new system. Online booking keeps Open/Paused, the pause
  note, open-again days and the test link (it still opens booking on one device
  while a kind is paused).
- A saved switch that still holds a `system` field reads fine; the field is ignored
  and dropped on the next save.
- Not part of this: `src/lib/parties/legacy-square.ts` and the other "LEGACY" helpers
  that read parties and classes already booked in Square. They go when the last
  Square-booked party and class have run.

Still to do outside the code (owner's call): remove the `BOOKING_SYSTEMS` Netlify
setting (any context; nothing reads it now), turn off online booking for the party
service in Square, and cancel Appointments Plus ($49/mo).
