# tenant/

This is the **only fork-specific directory**. Everything an agency deployment
changes should live here (plus `.env`); core packages and apps must never import
this directory directly — the config is loaded at each app entrypoint and passed
around as data.

- `agency.config.json` — the agency manifest: `tenantId`, branding (including the
  MINTUR `licenseNumber` injected into every generated document), locales, theme
  tokens, feature flags, destination geography, and the booking terms
  (`pricing`: child bands and per-booking or per-traveler fees; `policies`: the
  deposit plans and cancellation scales a package names by key; `payments`: the
  first-payment window, the card fee and the refund approval limits).
- `provinces.json` and `destinations.json` — where the agency operates, as data:
  per province (ISO code `CU01`…`CU16`, `CU99` the isle) the network state,
  casas, guides and drivers, advisory level, power cuts, fuel, road distance
  from Havana and the map label; per destination its province, theme, backup
  power, the curated packages that sleep there (by slug) and its map point.
  They hold no words: names, taglines and province lines are tenant content
  (`content.destinations`). `packages/config` validates both files
  (`loadTenantGeography`); without `provinces.json` the Destinations pages are
  404 and Home shows no destinations.
- `messages/<locale>.json` — the agency's own copy, merged over the core catalogs
  (`packages/i18n`) by the storefront. Any core key can be overridden (Vereda sets
  `packages.requestPill` to its 24-hour confirmation window); the agency's page
  content (Home, Destinations and each destination, Packages and Compare, Join, Support, Travel info, Blog,
  About, Privacy, the footer tagline, the "Cuba right now" conditions and the
  Home event strip) lives under `content`
  and is validated by the `@ota/schemas` content schemas.
  English ships first: where a locale file has no `content` for a page, the
  English content is shown. `messages/es.json` holds only the Join page, which
  is written in Spanish for Cuban partners. A page whose content is missing is a 404, except Home, which then
  shows only its search and the trips under the agency name.

## Placeholders to replace before launch

The default tenant (Vereda Expeditions) carries placeholder and mock data until the
agency publishes real data. Pages marked `"status": "placeholder"` show a
"Sample content" notice; set `"published"` once the agency has approved the text.
The manifest's business terms (`pricing`, `policies`, `proposals`, `customBuilder`,
`concierge`, `workerPayouts`, `payments.cardFeePercent`, `emergencyContacts`) can also be
set on the desk, Settings › Business terms, with two Super Admins; a section set there wins
over this file until it goes back to the file (`docs/schema-m9-business-terms.md`).

- `messages/en.json` → `content`: built from the design's copy (handoff v1.2). Its
  policies (deposit, fees, cancellation scale), figures and team are the design's
  sample content, not confirmed terms; the privacy notice is a draft written from
  `docs/pii-at-rest-review.md` for the owner and counsel to review. `legal` holds
  the OFAC certification statement and each consent's words with a version id
  (M3), taken from the Booking and Account boards; counsel must approve them, and
  any change to the words needs a new version so consent is asked again.
  `COOKIES_ANALYTICS` is the cookie banner's analytics words (placeholder,
  `cookies-analytics@2026-10-28`: adds the approximate location Plausible derives from the
  connection, `docs/plausible-hosting-plan.md` H7; English only, like the other legal words);
  there is no `COOKIES_MARKETING`, so the banner offers no marketing switch. The privacy
  notice's cookies paragraph describes the analytics cookie choice (draft). The
  `conditions` briefing (advisory level, power, fuel) and the `event` strip are
  design samples, not current information, and show a "Sample" badge until
  published. Join's figures (partners, payouts, review time) are the design's
  samples. Apart from Join, ES/FR content is not written yet.
- `provinces.json` / `destinations.json`: the design's sample network (casas,
  guides, drivers, advisory levels, power cuts, fuel) dated 3 Oct 2026. Only
  `trinidad` links a real package (`trinidad-heritage-trail`); only `vinales`
  has a full destination page in `content.destinations.details`.
- `agency.config.json`: `licenseNumber` (`MINTUR-2026-XXXX`), the
  `emergencyContacts` numbers (`+53 5555 …`), the `workerPayouts` office and
  pay sessions (the W-Earnings board's Saturday 10:00–13:00, oficina Vedado),
  the `payments.bankTransfer` details,
  and `supportEmail` (`desk@example.test`, a reserved domain that never delivers;
  in development Mailpit receives the Support form there). The `pricing` terms
  are the Booking board's samples: infants under 2 free, children up to 12 at
  60 %, a € 25 tourist card per traveler and a € 100 service fee per booking.
  They are frozen onto every package booking's price lines, so confirm them
  before launch. The M4 payment terms are samples too: the `standard` deposit
  plan (20 % when departure is more than 60 days away, balance due 30 days
  before), the `standard` cancellation scale (only the 45–31 day 10 % and 30–15
  day 25 % bands come from the boards; the other day ranges and the € 60 fee are
  guesses; the share kept is of what was paid), the 48-hour first-payment
  window, the refund limits (€ 500 alone, € 2,000 with two approvers; since M9
  these two and the window are the defaults of runtime thresholds that two Super
  Admins can change in Settings) and a card
  fee of 0 % until counsel rules on surcharges (PSD2 art. 62(4)). The M5
  `proposals` block is also a sample: 21 days of validity, a 4-working-hour
  response promise, a € 140 planning fee shown for transparency only (it is not
  added to the amount due), and the `standard` deposit/cancellation policy
  keys. The planning fee and validity are placeholders until the owner confirms
  them. The `customBuilder` block (status `placeholder`) holds the custom
  builder's transport and stay styles and the sample rates behind its estimate,
  taken from the Custom board (minivan € 28, classic car € 35, sedan € 24,
  colectivo € 15 per person per day; stays € 30–110 per night; a shared guide
  € 25 per person per day, a private one € 55 per group per day, an interpreter
  € 40 per group per day; € 5 carbon offset per night; a 12 % agency fee; a ± 6 %
  range). The builder shows a sample-rates notice while the status is
  `placeholder`; without the block it offers no styles and no estimate. The M8
  `disruptions` block (status `placeholder`) is the A-Disruption board's sample
  crisis framework: five scenarios (power outage, hurricane, fuel shortage, casa
  closure, flight cancellation), each with its trigger, playbook steps (owner and
  due time), traveler options A–D stating their money consequence, option A as the
  default when the deadline passes, and its compensation rule; the desk proposes a
  4-hour options deadline. A case copies these texts when it opens, so editing them
  never changes an open case. Supplier names were taken out of the options; the
  desk adapts each option before sending it. The optional `staff.allowedEmailDomains` (M9) limits staff
  invitations to the agency's domains (the board says `@vereda.travel` only); it is
  empty, so any domain is accepted, until the agency's mail domain is live.
  The M10 `concierge` block (status `placeholder`) holds the ticket concierge's
  terms: a sample € 15 fee per ticket, at most 8 seats per request (the
  database's cap) and 7 days to pay seats confirmed after the price locked. The
  event pages' fall-through rule, confirmation wording and arrival advice are
  placeholder copy in `tenant/messages` (`pages.events`), and the US note on
  concerts waits for counsel. Events themselves are desk data (Content ›
  Events); the dev seed adds a sample Havana Jazz Festival.

## Forking for a new agency

See `docs/forking.md` for the full workflow. In short:

1. Fork the repository.
2. `pnpm install && pnpm build`, then scaffold the manifest with
   `pnpm create:tenant --name "Agency Name" --license MINTUR-YYYY-XXXX` and edit
   `tenant/agency.config.json` (branding, locales, feature flags, theme); add
   brand assets under `tenant/assets/`.
3. Copy `.env.example` to `.env` and fill in secrets/services.
4. Deploy. Core updates merge from `upstream`; conflicts stay inside `tenant/`.

The manifest is validated with Zod (`packages/config`) at startup, so a malformed
manifest fails fast rather than leaking undefined branding into documents.
