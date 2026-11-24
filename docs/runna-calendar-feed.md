# Runna calendar feed: investigation and import design

## 1. Assessment of aidan-pf/runna-intervals

Reviewed at commit `5586b97` (single commit, MIT). Python, ~640 lines of parser
plus a CLI that uploads to Intervals.icu.

**How it works.** It fetches the private ICS URL, walks each `VEVENT`, unescapes
`DESCRIPTION`, splits it into blank-line paragraphs and matches each line against
a few regexes. Output is Intervals.icu text and a `workout_doc`.

**Formats it recognises** (from its code and tests, our only evidence of Runna's
wording until we see a real feed):

| Element | Example |
|---|---|
| Header | `Intervals • 5mi • 45m - 50m` |
| Paced step | `0.5mi at 6:45/mi`, optional `(6:30-7:00/mi)` or `(your target Half Marathon pace)`, optional `, 90s walking rest` |
| Easy step | `1.25mi warm up at a conversational pace (no faster than 8:40/mi)`, `… (or slower!)` |
| Rest | `90s walking rest` |
| Repeats | `3 reps of:` + `•` lines; `Repeat the following 4x:` + steps between `----------` lines |
| Footer | `📲 View in the Runna app: …` |
| Properties | `UID:UPCOMING_PLAN_WORKOUT-…`, `DTSTART` (date), `SUMMARY:🏃 Name • 5mi`, `X-WORKOUT-ESTIMATED-DURATION` (s) |

**Assumptions and fallbacks it makes, which are unsuitable for us:**

| Behaviour | Problem |
|---|---|
| Missing easy pace becomes **8:40/mi** (configurable) | invented target |
| Rests get a **15:00/mi walking pace** | invented target |
| Cool-down copies the warm-up pace | invented target |
| `(6:30-7:00/mi)` ranges **discarded** | loses Runna's actual target range |
| Notes like `(your target Half Marathon pace)` discarded | loses instructions |
| Unrecognised lines **silently dropped** | silent data loss |
| Time-based work steps (`3 min at …`) not supported | dropped |
| Single pace becomes `start = end` | turns a target into a fake range |
| Events with no parseable step skipped | silent data loss |

**Decision:** don't port the code. Reuse its *format knowledge* (credited in
`THIRD_PARTY_NOTICES.md`) in a new, stricter TypeScript parser:
`packages/core/src/runna/ics-workout-parser.ts`.

## 2. Our parser

* **RFC 5545 reader** (`ics/parse-ics.ts`, no dependencies): unfolds lines,
  unescapes text, reads parameters and nested components, and keeps each event's
  raw text.
* **Every description line is classified** as `header`, `step`, `block-start`,
  `block-delimiter`, `footer`, `instruction` or `unparsed`. Unparsed and
  instruction lines are stored and shown in review; nothing is dropped.
* **Exact values only.** A pace alert has only the fields Runna stated: `target`,
  `fastest`/`slowest` from a range, or a one-sided `no faster than` limit.
  Conversational steps and rests get no pace. Units stay as written.
* **Provenance.** Every step stores `source.origin` (`runna-ics`, `runna-pdf` or
  `user`) and the exact line it came from. A workout records `structureOrigin`,
  the Runna `UID`, the raw `SUMMARY`/`DESCRIPTION`/`VEVENT`, the header's stated
  distance and duration range, and Runna's estimated duration.
* **WorkoutKit shape.** A leading warm-up step becomes `warmup`, a trailing
  cool-down becomes `cooldown`, and everything else becomes `IntervalBlock`s in
  order. A stated pace range becomes `SpeedRangeAlert` and a single target
  becomes `SpeedThresholdAlert`. One-sided limits have no faithful WorkoutKit
  equivalent and are reported as `omitted`, not approximated.

Try it on a file (local files only; it never fetches a URL):

```bash
pnpm --filter @cadence/core parse-ics path/to/runna.ics
```

```bash
pnpm --filter @cadence/core parse-ics path/to/runna.ics --json
```

## 3. Merging PDF + calendar

| Pass | Rule | Result |
|---|---|---|
| 0 | Same Runna UID as a previous import | `matched` |
| 1 | Same date, same title, distance equal (or absent) | `matched`; several candidates means `ambiguous` |
| 2 | Same date, and title *or* distance equal | `probable` (reasons listed) |
| 3 | Same title and distance, date within ±3 days | `probable` ("date differs by +1 day") |
| — | Nothing found | `pdf-only` (distance summary kept) |
| — | Calendar event in the plan's dates with no PDF card | `ics-only` (keep or remove) |

`ambiguous` blocks saving until you choose a candidate or keep the PDF summary.
`probable` is labelled "Check match" and lists its reasons. The PDF date is
never changed automatically. A type or distance disagreement between the
sources becomes a warning, and the PDF value is kept.

## 4. Full-plan extraction: what we know and don't

This can't be settled without a real feed. The evidence so far:

* The event UIDs in the upstream tests are `UPCOMING_PLAN_WORKOUT-…`, which
  suggests the feed is built from **upcoming** workouts of the **current** plan.
* The upstream CLI filters to "today onwards" by default but has an `--all`
  option to "include past workouts", so past events *may* appear. Unconfirmed.
* Runna exposes **one calendar link per account**, with no plan selector. Feeds
  for **inactive plans are very unlikely**; each plan probably has to be active
  when its feed is downloaded.
* Runna adjusts paces as fitness changes, so a feed is a **snapshot** of the
  paces at download time.

The app measures coverage on every import: the feed's first and last dates, how
many workouts got steps, and which PDF weeks got none. Your first real import
will answer the question directly.

### Proposed capture routine (per plan, while subscribed)

1. In Runna, create the plan with the settings you want and **set its start date
   in the future** (for example, next month). If the feed holds upcoming
   workouts, the whole plan is then upcoming.
2. Download the plan overview PDF.
3. Download the feed: in Cadence use **Download from link**, or save the link's
   contents as a `.ics` file on a computer.
4. Import both in Cadence and look at the **coverage card**. "Every week has
   calendar details" means the plan is fully captured. Save it without making it
   active if it's for later; plans are independent and may overlap.
5. Switch Runna to the next plan and repeat.

If coverage turns out to be partial (for example, a rolling window of upcoming
weeks), the fallback is to re-download the feed while the plan progresses and
merge again. UID links make this safe. That needs "update a saved plan from a
newer feed", which isn't built yet. We'll build it only if the real feed shows
it's needed.

## 5. Data needed to validate against your real Runna workouts

1. **A downloaded `.ics` file** for a plan you also have as a PDF. Send the
   *file*, never the link. The link is a secret; the file's contents are not.
2. **That plan's overview PDF.**
3. **Screenshots** of 4–6 workouts in the Runna app: intervals with repeats, a
   tempo with a pace range, a progressive long run, hills, race-pace practice,
   strides or a fartlek. These let us check every step and pace against
   what Runna shows.
4. **Two feeds a day apart around a completed run** (before and after logging it),
   to learn whether completed workouts stay in the feed or change UID.
5. **A feed downloaded after switching your active plan**, to confirm whether
   the previous plan disappears.
6. Your Runna unit setting (miles or km), so both unit formats are covered.
