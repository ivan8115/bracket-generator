# Tournament Planner

Plans a court tournament: pools, playoffs, and who plays where and when.

## Web planner

Use it at https://ivan8115.github.io/bracket-generator/, or open `web/index.html` in a browser. There is nothing to install and it works offline.

- **Formats:** pools then playoffs, bracket only, or pools only, for up to 32 teams in one day.
- **Pool play:** choose how many games each team plays (3 by default) or have everyone play everyone.
- **Gold and silver brackets:** the top finishers in each pool go to gold and the rest to silver. Single elimination, or double elimination until the semifinals (5 or more teams).
- **Points:** pool and bracket games to 11, 15 or 21. The gold final is best of 3 (21, 21, 15) or one set to 25, 21, 15 or 11. Match minutes are separate and are yours to edit.
- **Losing a court:** there is one numbered order of play, and the next game goes on the next open court. The numbers depend on the teams, format, courts at the start and minimum rest, so changing match lengths, the start time or the courts during the day never renumbers a game. A table shows when you would finish for each hour you might lose a court.
- **Hat draw:** instead of typing team names, set how many teams and players per team. Players draw numbers to make Team 1, Team 2 and so on; the planner makes the draw slips and a team list to write names on.
- **Player plan:** one sheet to share with players: arrival and draw times, each team's game times, pool play by court, both brackets, and (optionally) what happens if a court is lost.
- **Finish-by guide:** with a "Done by" time set, a table for the organizer: depending on when the brackets start and how many courts are left, which way of playing the brackets still finishes on time (shorter games, a smaller silver bracket, or fewer gold games). Each line is timed, not guessed.
- **Output:** order of play, player plan, pool score sheets, gold and silver brackets, a court schedule, the finish-by guide, and draw slips and team list for a hat draw. Download any sheet as a PNG image, print one sheet or all of them, or copy the plan as text for a group chat.

"Save setup" writes a JSON file. "Open setup" reads that file or the older `tournament_config.json`.

It is a planner only: it does not take scores yet, so bracket games show "1st in Pool A" and "Winner of game 19". Pool rankings (wins, then point difference, then head-to-head) are worked out by hand on the pool sheet.

| File | What it does |
| --- | --- |
| `web/engine.js` | Pools, brackets and scheduling. No browser code. |
| `web/render.js` | Draws the sheets as SVG. |
| `web/app.js` | The form, files and image export. |
| `test/engine.test.js` | Tests. Run `node --test`. |

## Original Python generator

Makes one bracket PNG from a JSON config file. The web planner replaces it; it stays until you are ready to drop it.

### Run With Docker (Recommended)

Build image:

```bash
docker build -t bracket-generator .
```

Run generator (uses local `tournament_config.json`, writes PNG to current folder):

```bash
docker run --rm -v "$PWD:/app" -w /app bracket-generator
```

### Quick Start

1. Edit [`tournament_config.json`](./tournament_config.json).
2. Run:

```bash
python3 bracket_generator.py
```

The script always reads `tournament_config.json` from the working directory.

This creates:

- `tournament_bracket.png`

### Config File Format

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

### Config Fields

- `seeded_teams`: list of seeded team names (7 to 16 teams)
- `num_days`: number of tournament days (`1` or `2`)
- `day_times`: object keyed by day number as string (`"1"`, `"2"`) with:
  - `[start_time, end_time]` in 12-hour format (`"HH:MM AM/PM"`)
- `num_courts`: integer > 0
- `match_duration_minutes`: integer > 0

### Validation Rules

- Team count must be between 7 and 16.
- `num_days` must be 1 or 2.
- `day_times` must contain exactly the days from `1..num_days`.
  - If `num_days = 1`, only key `"1"` is allowed.
  - If `num_days = 2`, keys `"1"` and `"2"` are required.
- Times must use format like `"09:00 AM"`.

### Running Sanity Outputs (7 to 16 Teams)

Generate and validate PNG brackets for all supported team sizes:

```bash
python3 bracket_sanity_test.py
```

This generates:

- `tournament_bracket_7.png` ... `tournament_bracket_16.png`
