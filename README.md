# Bracket Generator

Generate a tournament bracket PNG from a JSON config file.

## Run With Docker (Recommended)

Build image:

```bash
docker build -t bracket-generator .
```

Run generator (uses local `tournament_config.json`, writes PNG to current folder):

```bash
docker run --rm -v "$PWD:/app" -w /app bracket-generator
```

## Quick Start

1. Edit [`tournament_config.json`](./tournament_config.json).
2. Run:

```bash
python3 bracket_generator.py
```

The script always reads `tournament_config.json` from the working directory.

This creates:

- `tournament_bracket.png`

## Config File Format

Example:

```json
{
  "seeded_teams": [
    "Team 1",
    "Team 2",
    "Team 3",
    "Team 4",
    "Team 5",
    "Team 6",
    "Team 7",
    "Team 8"
  ],
  "num_days": 1,
  "day_times": {
    "1": ["09:00 AM", "05:00 PM"]
  },
  "num_courts": 2,
  "match_duration_minutes": 45
}
```

## Config Fields

- `seeded_teams`: list of seeded team names (7 to 16 teams)
- `num_days`: number of tournament days (`1` or `2`)
- `day_times`: object keyed by day number as string (`"1"`, `"2"`) with:
  - `[start_time, end_time]` in 12-hour format (`"HH:MM AM/PM"`)
- `num_courts`: integer > 0
- `match_duration_minutes`: integer > 0

## Validation Rules

- Team count must be between 7 and 16.
- `num_days` must be 1 or 2.
- `day_times` must contain exactly the days from `1..num_days`.
  - If `num_days = 1`, only key `"1"` is allowed.
  - If `num_days = 2`, keys `"1"` and `"2"` are required.
- Times must use format like `"09:00 AM"`.

## Running Sanity Outputs (7 to 16 Teams)

Generate and validate PNG brackets for all supported team sizes:

```bash
python3 bracket_sanity_test.py
```

This generates:

- `tournament_bracket_7.png` ... `tournament_bracket_16.png`
