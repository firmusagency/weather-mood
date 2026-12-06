# Weather Mood: working notes for Claude Code sessions

Weather-aware day-trip recommendations for hotels and hosts in Chania, Crete. Hotels pay, guests use it free.
Read `README.md` first: it documents every screen, script, workflow and data file. This file holds the
decisions and conventions that are not obvious from the code.

## Decisions already made (do not re-open without the owner)

- Product name stays **Weather Mood**. Region: Chania only for now; no "all of Crete".
- Business model: hotels/hosts pay a subscription; guests never pay; **taverns and local partners are never charged**
  (they are observers and partners, not customers).
- Free tiers first; the only planned mandatory cost before the first paying customer is the Open-Meteo commercial
  subscription (secret `OPEN_METEO_API_KEY`). National Observatory (meteo.gr) daily files are used for verification
  only; ask for written permission before commercial launch.
- Correctness beats agreement: when the owner questions a forecast, verify against data (Windy, stations) and fix the
  engine rather than argue. Every engine change comes with a test in `tests/`.
- Hard limits sit above the score (`hardLimits` in `src/engine/scoring.ts`): cold or rainy days are not beach days,
  rain in the mountains rules gorges out. Thresholds are in README; change them only with the owner.
- Water temperature (owner's request, 2026-11-13; sources in `docs/water-temperature-2026-11-13.md`): the bands are `WATER_BANDS`
  (26 / 22 / 20 / 18 / 16), comfort is per profile (`waterComfort`: 22°, 23° for family and senior), the cold hard limits stay at
  18° / 16° water for ordinary guests. Winter swimmers are a seventh profile (`winter`, `WINTER_SWIM`): lower cold limits, same sea, wind
  and rain limits, and a cold-water note on the card below 20°. The owner confirmed these numbers on 2026-11-13 («κράτα τα έτσι»); the
  winter profile is shown all year.
- Guest-facing text is plain language in EL/EN/DE/FR, never scores or jargon. Staff see numbers in the dashboard.
- Privacy (2026-11-13, README «Απόρρητο επισκεπτών», `docs/privacy-2026-11-13.md`): the guest pages load nothing from third parties
  (fonts are self-hosted; do not add hosted fonts, analytics or embeds), the privacy note (`src/guest/privacy.ts`) states only what the
  code does and must change in the same commit as any change to what is stored, sent or kept (`src/engine/retention.ts`,
  `tests/privacy.test.ts`). The repository and the site are public: nothing a guest typed leaves the database unmasked.
- Never put model identifiers or AI attribution in repo files, PR titles or commit bodies beyond the standard trailer.

## Where things live

- Engine: `src/engine/` (analysis → scoring → recommend; synopsis; stay planner; verification; feedback calibration).
- Guest page: `src/guest/` (phone, lobby, reception form, QR card, stay planner, push). Dashboard: `src/ui/`.
  Public accuracy page: `src/accuracy/`.
- Per-property configuration: `src/data/properties.json` (name, brand, logo, favourites, tips). The first entry is the default
  property and owns the top level of `evening.json` / `plan-b.json` / `weekly.json`; further entries get their own picks,
  messages, push audience, weekly report and install manifest under `others` (README «Πολλά καταλύματα»). Still one demo entry. Spots: `src/data/spots.ts`
  (all `verified: false` until the owner confirms the practical details). Positions and `facing` were checked against the
  OpenStreetMap coastline on 2026-12-06 (`docs/spots-map-check-2026-12-06.md`, `src/data/coast-chania.json`): `npm run spots:check`
  and `tests/spots.test.ts` must stay green when a spot is added or moved. `shelteredFrom`, `waveFactor` and the practical
  details were not touched: the map cannot tell them; the owner has a yes/no list.
- Data that accumulates (the moat): `data/archive/` (one next-day forecast per day), `data/verification/`,
  `data/messages/`, `data/feedback/`, `data/reports/`. Never delete or rewrite these.
- Live site: GitHub Pages from `.github/workflows/pages.yml` → https://firmusagency.github.io/weather-mood/
  (`guest.html`, `accuracy.html`). A custom domain will replace it later; then set `VITE_BASE=/` in the deploy workflow
  and the `VITE_GUEST_URL` / `VITE_DASHBOARD_URL` variables.
- Database: Supabase project `weather-mood` (firmusagency's org). Anon key may only INSERT; service key is a GitHub
  secret used by the nightly scripts. Migrations in `supabase/migrations/`.

## Conventions

- Branch: `claude/gifted-tesla-83gi9j` is the working and default branch; bots commit data to it several times a day,
  so always `git pull --rebase` before pushing. Checkpoints are branches named `checkpoint-N-...` (tags cannot be pushed
  from the cloud session).
- `npm test` (vitest) and `npm run typecheck` must pass before every push. `npm run build` builds all three pages.
- Demos for the owner: `npm run demo:guest|demo:page|demo:accuracy` produce single-file pages in `dist-single/`
  that are published as Claude artifacts; they are static snapshots, the live site is the source of truth.
- GitHub runs `schedule:` crons 4–6 h late here. The on-time runs are dispatched by Supabase pg_cron
  (`supabase/migrations/0003_scheduler.sql`, schema `ops`, Athens-time check); the GitHub crons are a late fallback and the
  evening/morning/weekly workflows skip it unless the output is really missing and the Athens hour still makes sense
  (the first guard compared file dates and let a fallback through at 01:50; never judge by "tomorrow" in a late job). Needs the vault secret `github_dispatch_token`
  (fine-grained PAT, Actions: write, no expiry; in place since 2026-11-07); `select * from ops.dispatch_status` shows what happened.
- Second chance: the scheduler dispatches the evening (18:10) and the morning check (06:15) once more with
  `only_if_missing=true` (`supabase/migrations/0004_second_chance.sql`, applied 2026-11-12); the workflow guard makes it a
  ten-second no-op when the first run produced its output. A failed forecast fetch no longer fails those workflows: they
  use the last snapshot (≤ 20 h). Applying a migration through the Supabase tool needs the owner's approval click.
- Plan B: the check runs at 05:50, the guests' notification at 08:30 (owner's decision, 2026-11-12; `planb-send.yml`,
  `supabase/migrations/0005_planb_send.sql`). Guests can stop notifications from the page (`disablePush`); the dead
  subscription is removed at the next send.
- Health check (`src/engine/health.ts`, `npm run health`): runs at the end of every evening and morning workflow and is strict
  in the scheduler's second-chance run, so a missing evening message turns that run red (GitHub emails the owner). When you
  add a recurring output, add its check there: three things broke silently for days before this existed.
- Open-Meteo's free limit is per minute and counts locations × (variables × models / 10). The snapshot paces its day requests
  (25 s) and retries; adding variables or models to `MODEL_VARS`/`ATMOS_VARS` raises the cost of every run, so after such a
  change check that the next snapshot still has `outlook` (it silently lost it from 8 to 12 Nov 2026 after per-model rain).
- The sandbox reaches `api.openstreetmap.org` (map calls by bounding box; Overpass and Geofabrik reset the connection).
- Open-Meteo is not reachable from the cloud sandbox: data comes from the GitHub Actions; trigger `snapshot.yml` to
  refresh and pull the result.
- The owner reads Greek; reply in Greek, keep code and commit messages in English.

## Open next steps (as of 2026-12-05)

- `AFTER_RAIN` thresholds (gorges after rain) stay as set: public closure notices show OFYPEKA shuts Samaria on a same-day
  forecast of ~8–10 mm (we are stricter) and keeps it shut for inspections after heavy rain (see
  `docs/gorges-after-rain-2026-11-09.md`). Re-check only against the official status in season (May–Oct 2027).
- Samaria official status is read twice a day (`scripts/samaria-status.ts` → `public/data/closures.json`, engine `closures.ts`);
  the in-season weather-closure wording has not been seen yet, so check `data/closures/log.jsonl` in May 2027 and adjust the parser
  (the park is closed for the season until 9 April 2027).
- Rain calibration (`docs/rain-calibration-2026-11-01.md`, re-checked 2026-12-05 with 48 days): the caution limit stays at
  60% / 1 mm. Lowering it to 40% / 0.5 mm caught 5 more rains and almost doubled the false alarms (13 → 25), and none since
  11 Nov; "majority of models ≥ 0.5 mm" is not yet worth a rule (26 rainy station-days). Next look: after the unsettled spring
  spell (April 2027), `npm run rain:calibration` (`-- --from=YYYY-MM-DD` for a period).
- Station gust calibration (`src/engine/stationcal.ts`, `docs/station-gusts-2026-11-10.md`) is live since late November 2026:
  Falasarna ×1.12 applied; Paleochora settled at 1.06 (no bias, nothing applied); Elafonisi and Kissamos read low and are never
  used to lower a forecast. It recomputes every night over a 60-day window; nothing to do unless a factor looks wrong.
- Dependencies (2026-12-05): nodemailer 10 and vitest 5 (advisories); `npm audit` was clean. npm 10.9 fails to install vitest 4
  (`edgesOut` error), so stay on 5. Email is still off (no `SMTP_HOST` secret); the sender was checked against a local SMTP sink.
- Season sense (2026-11-10): beaches lose points below feels-like 24° (`SWIM_COMFORT`) / water below the profile's comfort, outdoor windows end by
  sunset, sunbeds/canteens are promised May–October only. These are score tunings, not hard limits; the owner has not
  reviewed the numbers. Revisit in spring when beaches return to the top of the picks.
- Push subscriptions lapse after 10 days without a page open and the browser re-registers by itself on the next open (`PUSH_IDLE`,
  `refreshPush`); the evening log line reports `lapsed`. If the owner's own phone stops getting the message, that is why: open the page.
- Push: the only setting is the secret `VAPID_PRIVATE_KEY` (the owner generated their own key on 2026-11-11; nobody else has
  it). The public key is derived from it, in the deploy (`scripts/vapid-public.ts` → page build) and in the sending scripts,
  so the pair cannot drift; `.env` holds only a fallback. Browsers that opted in under an older key renew themselves when
  the page loads (or through the same button). Push and email run inside try/catch: they can never again stop the message
  from being committed (that happened once, 2026-11-10 17:40). First delivery confirmed on 2026-11-11 17:50 ("push: 1 sent", the owner's iPhone).
  On iPhone web push exists only for the page installed on the Home Screen: in a Safari tab the box now shows the three
  install steps (the owner had tapped the WhatsApp fallback there without knowing). A failed subscribe shows its reason.
- Dropped for now (owner, 2026-11-09): tavern observer network (no incentive to offer) and the boat-company line
  (Cretan Daily Cruises publishes no cancellations; only by phone 28220 22888). Revisit when there is a pilot hotel.
