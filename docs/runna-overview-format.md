# Runna "Plan Overview" PDF: format notes

Derived from two real exports (`packages/core/fixtures/`), produced by cairo
1.15.12, A4 landscape (841 × 595 pt), one page per 8 weeks.

## Layout

| Element | How it appears | How the parser reads it |
|---|---|---|
| Heading | `KARAN: YOUR HALF MARATHON PLAN` (16.5 pt) | regex `^(name): YOUR (goal) PLAN$` → athlete, goal |
| Legend | `Easy Run, Intervals, Tempo, Hills, Long Run, [Time Trial], Race` on the heading baseline | used to cross-check types |
| Day columns | `MONDAY` … `SUNDAY` header text | column centres → column bounds |
| Week rows | `WEEK n` + date label below (`DEC 14TH`, **no year**) | row bands between labels |
| Workout card | 5.5 × 48 pt accent bar (gradient pattern) + solid border colour | bar position → (week, day); colour → type |
| Card text | line 1 distance (`4.5mi`), then title lines, race cards add `M/D/YY` | grouped by baseline in reading order |
| Rest | plain `Rest` text in a cell | recorded as a rest day |

## Type colours

| Colour | Type |
|---|---|
| `#45ba28` | Easy |
| `#e58021` | Intervals |
| `#edc30d` | Tempo |
| `#2a5b2f` | Hills |
| `#562e87` | Long run |
| `#b6333f` | Time trial |
| `#931513` | Race |

An unknown colour is never mapped by guesswork. The session's type is left
empty and flagged as an error the user resolves during review. A colour within
a small distance of exactly one known colour is accepted with a warning.

## Year resolution

Week labels carry no year. In order:

1. **Race date printed on a card** (`4/3/27`). The parser tries both M/D and D/M
   and accepts only the reading that matches the card's grid position. Every
   week label must also be a Monday in that year.
2. Otherwise, the **single year within −1…+2 of today** in which week 1's label
   falls on a Monday and every later label matches. This is accepted with a warning
   that asks the user to confirm.
3. Otherwise **unresolved**: dates stay empty and the user picks the start Monday.

## Not in the export

Warm-up/cool-down, repetitions, recoveries, target paces, effort levels and
notes. Titles such as "Tempo 2 Miles" or "800m Repeats" are kept verbatim and
never expanded into steps.
