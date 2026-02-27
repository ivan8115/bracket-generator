import io
import json
import subprocess
import sys
from html import escape
from datetime import datetime, timedelta
from typing import List, Dict, Tuple, Optional

class TournamentInput:
    def __init__(self, 
                 seeded_teams: List[str], 
                 num_days: int, 
                 day_times: Dict[int, Tuple[str, str]],
                 num_courts: int,
                 match_duration_minutes: int):
        self.seeded_teams = seeded_teams
        self.num_days = num_days
        self.day_times = day_times
        self.num_courts = num_courts
        self.match_duration_minutes = match_duration_minutes


class SchedulingError(Exception):
    pass


def _validate_tournament_input(input_data: TournamentInput) -> None:
    if not (7 <= len(input_data.seeded_teams) <= 16):
        raise ValueError("seeded_teams must contain between 7 and 16 teams.")
    if input_data.num_days not in (1, 2):
        raise ValueError("num_days must be 1 or 2.")
    if input_data.num_courts <= 0:
        raise ValueError("num_courts must be greater than 0.")
    if input_data.match_duration_minutes <= 0:
        raise ValueError("match_duration_minutes must be greater than 0.")

    expected_days = set(range(1, input_data.num_days + 1))
    actual_days = set(input_data.day_times.keys())
    if actual_days != expected_days:
        raise ValueError(
            f"day_times must include exactly days {sorted(expected_days)}; got {sorted(actual_days)}."
        )

    for day, times in input_data.day_times.items():
        if not isinstance(times, tuple) or len(times) != 2:
            raise ValueError(f"day_times[{day}] must be a tuple/list like ('09:00 AM', '05:00 PM').")
        start_str, end_str = times
        try:
            datetime.strptime(start_str, "%I:%M %p")
            datetime.strptime(end_str, "%I:%M %p")
        except ValueError as exc:
            raise ValueError(
                f"Invalid time format in day_times[{day}]. Use format like '09:00 AM'."
            ) from exc


def load_tournament_input_from_config(config_path: str) -> TournamentInput:
    with open(config_path, "r", encoding="utf-8") as f:
        raw = json.load(f)

    required_keys = [
        "seeded_teams",
        "num_days",
        "day_times",
        "num_courts",
        "match_duration_minutes",
    ]
    missing = [k for k in required_keys if k not in raw]
    if missing:
        raise ValueError(f"Missing required config keys: {', '.join(missing)}")

    day_times_raw = raw["day_times"]
    if not isinstance(day_times_raw, dict):
        raise ValueError("day_times must be an object with day numbers as keys, e.g. {'1': ['09:00 AM', '05:00 PM']}.")

    day_times: Dict[int, Tuple[str, str]] = {}
    for day_key, times in day_times_raw.items():
        day = int(day_key)
        if not isinstance(times, (list, tuple)) or len(times) != 2:
            raise ValueError(f"day_times[{day_key}] must be a list/tuple of [start, end].")
        day_times[day] = (str(times[0]), str(times[1]))

    input_data = TournamentInput(
        seeded_teams=[str(team) for team in raw["seeded_teams"]],
        num_days=int(raw["num_days"]),
        day_times=day_times,
        num_courts=int(raw["num_courts"]),
        match_duration_minutes=int(raw["match_duration_minutes"]),
    )
    _validate_tournament_input(input_data)
    return input_data

class Game:
    def __init__(
        self,
        game_id: int,
        team1: Optional[str],
        team2: Optional[str],
        depends_on: Optional[List[Tuple[int, str]]] = None  # (game_id, 'W' or 'L')
    ):
        self.game_id = game_id
        self.team1 = team1
        self.team2 = team2
        self.depends_on = depends_on or []
        self.court: Optional[str] = None
        self.start_time: Optional[datetime] = None
        self.day: Optional[int] = None

    def __repr__(self):
        return f"Game {self.game_id}: {self.team1} vs {self.team2}"

class Round:
    def __init__(self, name: str):
        self.name = name
        self.games: List[Game] = []

    def add_game(self, game: Game):
        self.games.append(game)

class TimeSlot:
    def __init__(self, day: int, start_time: datetime, court: str):
        self.day = day
        self.start_time = start_time
        self.court = court

    def __repr__(self):
        return f"Day {self.day} - {self.start_time.strftime('%I:%M %p')} on {self.court}"

class Scheduler:
    def __init__(self, input_data: TournamentInput, rounds: List[Round]):
        self.input = input_data
        self.rounds = rounds
        self.all_games: List[Game] = [game for r in rounds for game in r.games]
        self.round_index_by_game_id: Dict[int, int] = {}
        self.game_finish_times: Dict[int, datetime] = {}
        self.time_slots: List[TimeSlot] = []

        for r_idx, r in enumerate(rounds):
            for g in r.games:
                self.round_index_by_game_id[g.game_id] = r_idx

        for day in sorted(self.input.day_times.keys()):
            start_str, end_str = self.input.day_times[day]
            start_time = self._parse_time(start_str)
            end_time = self._parse_time(end_str)

            day_offset = timedelta(days=day - 1)
            current = start_time + day_offset
            adjusted_end_time = end_time + day_offset
            if adjusted_end_time <= current:
                adjusted_end_time += timedelta(days=1)

            while current + timedelta(minutes=self.input.match_duration_minutes) <= adjusted_end_time:
                for court_id in range(1, self.input.num_courts + 1):
                    court = f"Court {court_id}"
                    self.time_slots.append(TimeSlot(day, current, court))
                current += timedelta(minutes=self.input.match_duration_minutes)

        self.time_slots.sort(key=lambda x: (x.day, x.start_time, x.court))

    def _parse_time(self, time_str: str) -> datetime:
        return datetime.strptime(time_str, "%I:%M %p")

    def _extract_literal_teams(self, game: "Game") -> set:
        """
        Collect literal team identifiers for a game.
        Only includes known teams; avoids speculative dependency expansion.
        """
        teams = set()
        if game.team1: teams.add(game.team1)
        if game.team2: teams.add(game.team2)
        return teams


    def schedule_games(self):
        scheduled_games = set()
        remaining_games = self.all_games.copy()

        # track which teams played in each slot to detect back-to-back
        # key: (day, start_time) -> set(team names)
        occupancy = {}

        match_delta = timedelta(minutes=self.input.match_duration_minutes)

        for timeslot in self.time_slots:
            # Build candidate lists for this slot
            clean_candidates = []   # no back-to-back
            fallback_candidates = []  # would be back-to-back, used only if needed

            start_str, _ = self.input.day_times[timeslot.day]
            day_start = self._parse_time(start_str) + timedelta(days=timeslot.day - 1)

            prev_key = (timeslot.day, timeslot.start_time - match_delta)
            played_prev = occupancy.get(prev_key, set())

            for i, game in enumerate(remaining_games):
                # deps satisfied?
                dep_ids = [gid for gid, _ in game.depends_on]
                if not all(dep in scheduled_games for dep in dep_ids):
                    continue

                # time ready? (respect earliest finish of deps)
                earliest_start = max(
                    [self.game_finish_times.get(dep, day_start) for dep in dep_ids],
                    default=day_start
                )
                if timeslot.start_time < earliest_start:
                    continue

                # back-to-back check (if any known team appeared in the immediately previous slot)
                teams = self._extract_literal_teams(game)
                conflict = bool(teams & played_prev)

                round_idx = self.round_index_by_game_id.get(game.game_id, 0)
                candidate = (round_idx, game.game_id, i, game, conflict)
                if conflict:
                    fallback_candidates.append(candidate)
                else:
                    clean_candidates.append(candidate)

            # pick a candidate: prefer clean, else fallback (with notice)
            picked = None
            forced_b2b = False
            if clean_candidates:
                picked = min(clean_candidates)
            elif fallback_candidates:
                picked = min(fallback_candidates)
                forced_b2b = True

            if picked is None:
                # no game fits this slot (deps/time) — skip this slot
                continue

            _, _, i, game, _ = picked

            # Assign
            game.start_time = timeslot.start_time
            game.day = timeslot.day
            game.court = timeslot.court

            self.game_finish_times[game.game_id] = timeslot.start_time + match_delta
            scheduled_games.add(game.game_id)

            # record occupancy for back-to-back detection in next slot
            key = (timeslot.day, timeslot.start_time)
            occ = occupancy.setdefault(key, set())
            occ |= self._extract_literal_teams(game)

            if forced_b2b:
                print(f"[Notice] Forced back-to-back: {describe_matchup(game)}")

            print(
                f"Scheduled Game {game.game_id}: {describe_matchup(game)} | "
                f"{timeslot.start_time.strftime('%I:%M %p')} on {timeslot.court} (Day {timeslot.day})"
            )

            # remove from remaining
            remaining_games.pop(i)

        if remaining_games:
            unscheduled_ids = [g.game_id for g in remaining_games]
            unmet_deps = []
            for game in remaining_games:
                missing = [dep_id for dep_id, _ in game.depends_on if dep_id not in scheduled_games]
                if missing:
                    unmet_deps.append((game.game_id, missing))

            reasons: List[str] = []
            if not self.time_slots:
                reasons.append("No valid timeslots were generated from day_times/match_duration_minutes.")
            if unmet_deps:
                details = ", ".join([f"G{gid} missing {deps}" for gid, deps in unmet_deps[:6]])
                reasons.append(f"Some games are blocked by unmet dependencies: {details}.")
            else:
                reasons.append("Insufficient court time/slots to place all games.")

            raise SchedulingError(
                "Unable to create a complete schedule.\n"
                f"Scheduled: {len(scheduled_games)} / {len(self.all_games)} games.\n"
                f"Unscheduled game IDs: {unscheduled_ids[:12]}{'...' if len(unscheduled_ids) > 12 else ''}\n"
                + "\n".join(reasons)
                + "\nTry increasing num_days, extending day_times, adding courts, or reducing match_duration_minutes."
            )

        print("\nFinal Game Schedule:")
        for game in sorted(self.all_games, key=lambda g: (g.day, g.start_time, g.court)):
            print(
                f"Game {game.game_id}: {describe_matchup(game)} | "
                f"{game.start_time.strftime('%I:%M %p')} on {game.court} (Day {game.day})"
            )

def _dep_for_side(game: "Game", side_idx: int):
    deps = game.depends_on or []
    if len(deps) >= 2:
        return deps[side_idx]
    if len(deps) == 1:
        # If exactly one dep exists, assign it to whichever side is empty.
        if side_idx == 0 and not game.team1:
            return deps[0]
        if side_idx == 1 and not game.team2 and game.team1:
            return deps[0]
        # If both sides are empty and only one dep is given, show it on the left, TBD on right.
        if side_idx == 0 and not game.team1 and not game.team2:
            return deps[0]
    return None

def describe_side(game: "Game", side_idx: int) -> str:
    # Prefer literal team if present
    if side_idx == 0 and game.team1:
        return game.team1
    if side_idx == 1 and game.team2:
        return game.team2
    # Otherwise, use dependency if we can map one
    dep = _dep_for_side(game, side_idx)
    if dep:
        dep_id, res = dep
        role = "Winner" if res == "W" else "Loser"
        return f"{role} of Game {dep_id}"
    return "TBD"

def describe_matchup(game: "Game") -> str:
    return f"{describe_side(game, 0)} vs {describe_side(game, 1)}"

class GraphvizExporter:
    def __init__(self, rounds: List[Round], filename: str = "tournament_bracket"):
        self.rounds = rounds
        self.filename = filename

    @staticmethod
    def _escape_dot_text(text: str) -> str:
        return text.replace("\\", "\\\\").replace("\"", "\\\"")

    @staticmethod
    def _escape_html_text(text: str) -> str:
        return (
            text.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")
        )

    @staticmethod
    def _round_theme(round_name: str) -> Dict[str, str]:
        name = round_name.lower()
        if "championship" in name:
            return {
                "cluster_fill": "#fef3c7",
                "cluster_border": "#f59e0b",
                "header_fill": "#f59e0b",
                "header_font": "#111827",
                "game_fill": "#fff8dc",
                "game_border": "#d97706",
            }
        if "semi" in name:
            return {
                "cluster_fill": "#dbeafe",
                "cluster_border": "#3b82f6",
                "header_fill": "#3b82f6",
                "header_font": "#ffffff",
                "game_fill": "#eff6ff",
                "game_border": "#60a5fa",
            }
        if "loser" in name:
            return {
                "cluster_fill": "#fee2e2",
                "cluster_border": "#ef4444",
                "header_fill": "#ef4444",
                "header_font": "#ffffff",
                "game_fill": "#fff1f2",
                "game_border": "#f87171",
            }
        if "play-in" in name:
            return {
                "cluster_fill": "#f3e8ff",
                "cluster_border": "#a855f7",
                "header_fill": "#a855f7",
                "header_font": "#ffffff",
                "game_fill": "#faf5ff",
                "game_border": "#c084fc",
            }
        return {
            "cluster_fill": "#dcfce7",
            "cluster_border": "#22c55e",
            "header_fill": "#22c55e",
            "header_font": "#052e16",
            "game_fill": "#f0fdf4",
            "game_border": "#4ade80",
        }

    @staticmethod
    def _display_round_name(round_name: str) -> str:
        if round_name == "Winners Round 1":
            return "Round 1"
        return round_name

    @staticmethod
    def _ordering_sequence_for_round(round_name: str, ordered_games: List["Game"]) -> List["Game"]:
        """
        Dot's crossing minimization can reorder the first winners round.
        This compensated sequence preserves visible top->bottom order 1..4.
        """
        if round_name == "Winners Round 1" and len(ordered_games) == 4:
            return [ordered_games[2], ordered_games[0], ordered_games[3], ordered_games[1]]
        return ordered_games

    def export_to_png(self):
        # Build DOT string entirely in memory
        dot_buffer = io.StringIO()
        dot_buffer.write("digraph TournamentBracket {\n")
        dot_buffer.write("  graph [\n")
        dot_buffer.write("    rankdir=LR,\n")
        dot_buffer.write("    bgcolor=\"#f8fafc\",\n")
        dot_buffer.write("    pad=0.35,\n")
        dot_buffer.write("    nodesep=0.50,\n")
        dot_buffer.write("    ranksep=1.60,\n")
        dot_buffer.write("    splines=polyline\n")
        dot_buffer.write("  ];\n")
        dot_buffer.write("  node [shape=plain, fontname=\"Helvetica\", fontsize=12];\n")
        dot_buffer.write("  edge [fontname=\"Helvetica\", fontsize=10, color=\"#64748b\", penwidth=1.3];\n")

        for round_idx, rnd in enumerate(self.rounds, start=1):
            safe_id = rnd.name.replace(" ", "_").replace("-", "_")
            theme = self._round_theme(rnd.name)
            label = self._escape_dot_text(self._display_round_name(rnd.name))

            dot_buffer.write(f"  subgraph cluster_{round_idx}_{safe_id} {{\n")
            dot_buffer.write(f"    label=\"{label}\";\n")
            dot_buffer.write("    labeljust=l;\n")
            dot_buffer.write("    labelloc=t;\n")
            dot_buffer.write("    fontsize=16;\n")
            dot_buffer.write("    fontname=\"Helvetica-Bold\";\n")
            dot_buffer.write("    margin=18;\n")
            dot_buffer.write("    style=\"rounded,filled\";\n")
            dot_buffer.write(f"    color=\"{theme['cluster_border']}\";\n")
            dot_buffer.write(f"    fillcolor=\"{theme['cluster_fill']}\";\n")

            ordered_games = sorted(rnd.games, key=lambda g: g.game_id)
            for game in ordered_games:
                side_a = self._escape_html_text(describe_side(game, 0))
                side_b = self._escape_html_text(describe_side(game, 1))
                game_title = self._escape_html_text(f"Game {game.game_id}")
                schedule_text = ""
                if game.start_time and game.court:
                    schedule_text = self._escape_html_text(
                        f"{game.start_time.strftime('%I:%M %p')} @ {game.court}"
                    )

                table_rows = [
                    f"<TR><TD BGCOLOR=\"{theme['header_fill']}\" ALIGN=\"CENTER\" "
                    f"CELLPADDING=\"6\"><FONT COLOR=\"{theme['header_font']}\" "
                    f"POINT-SIZE=\"12\"><B>{game_title}</B></FONT></TD></TR>",
                    f"<TR><TD ALIGN=\"LEFT\" BGCOLOR=\"{theme['game_fill']}\" "
                    f"CELLPADDING=\"6\">{side_a}</TD></TR>",
                    f"<TR><TD ALIGN=\"LEFT\" BGCOLOR=\"{theme['game_fill']}\" "
                    f"CELLPADDING=\"6\">{side_b}</TD></TR>",
                ]
                if schedule_text:
                    table_rows.append(
                        "<TR><TD ALIGN=\"CENTER\" CELLPADDING=\"5\">"
                        f"<FONT COLOR=\"#475569\" POINT-SIZE=\"10\">{schedule_text}</FONT></TD></TR>"
                    )

                dot_buffer.write(
                    f"    g{game.game_id} [label=<\n"
                    "      <TABLE BORDER=\"1\" CELLBORDER=\"0\" CELLSPACING=\"0\" "
                    f"CELLPADDING=\"0\" STYLE=\"rounded\" COLOR=\"{theme['game_border']}\">\n"
                    f"        {''.join(table_rows)}\n"
                    "      </TABLE>\n"
                    "    >];\n"
                )

            if ordered_games:
                display_order = self._ordering_sequence_for_round(rnd.name, ordered_games)
                anchor_id = f"round_{round_idx}_anchor"
                dot_buffer.write(
                    f"    {anchor_id} [label=\"\", shape=point, width=0, height=0, "
                    "style=invis, ordering=out];\n"
                )
                same_rank_nodes = "; ".join([f"g{game.game_id}" for game in ordered_games]) + ";"
                dot_buffer.write(f"    {{ rank=same; {anchor_id}; {same_rank_nodes} }}\n")
                for game in display_order:
                    dot_buffer.write(
                        f"    {anchor_id} -> g{game.game_id} "
                        "[style=invis, weight=1000, minlen=1, constraint=false];\n"
                    )
                for prev_game, next_game in zip(display_order, display_order[1:]):
                    dot_buffer.write(
                        f"    g{prev_game.game_id}:s -> g{next_game.game_id}:n "
                        "[style=invis, weight=1000, minlen=1, constraint=true];\n"
                    )
            dot_buffer.write("  }\n")

        for rnd in self.rounds:
            for game in rnd.games:
                for dep_game_id, outcome in game.depends_on:
                    edge_color = "#16a34a" if outcome == "W" else "#dc2626"
                    dot_buffer.write(
                        f"  g{dep_game_id}:e -> g{game.game_id}:w "
                        f"[color=\"{edge_color}\"];\n"
                    )

        dot_buffer.write("}\n")
        dot_str = dot_buffer.getvalue()
        dot_buffer.close()

        # Send DOT string directly to Graphviz to get PNG
        try:
            subprocess.run(
                ["dot", "-Tpng", "-Gdpi=300", "-o", f"{self.filename}.png"],
                input=dot_str.encode("utf-8"),
                check=True
            )
            print(f"Bracket exported as {self.filename}.png")
        except FileNotFoundError:
            print("Error: Graphviz 'dot' command not found. Install Graphviz to generate PNG.")
        except subprocess.CalledProcessError as e:
            print(f"Error generating PNG: {e}")

class SvgBracketExporter:
    def __init__(self, rounds: List[Round], filename: str = "tournament_bracket"):
        self.rounds = rounds
        self.filename = filename

    @staticmethod
    def _round_kind(round_name: str) -> str:
        name = round_name.lower()
        if "loser" in name:
            return "loser"
        if "semi" in name or "championship" in name:
            return "final"
        return "winner"

    @staticmethod
    def _round_theme(round_name: str) -> Dict[str, str]:
        name = round_name.lower()
        if "championship" in name:
            return {
                "cluster_fill": "#fef3c7",
                "cluster_border": "#f59e0b",
                "header_fill": "#f59e0b",
                "header_font": "#111827",
                "game_fill": "#fff8dc",
                "game_border": "#d97706",
            }
        if "semi" in name:
            return {
                "cluster_fill": "#dbeafe",
                "cluster_border": "#3b82f6",
                "header_fill": "#3b82f6",
                "header_font": "#ffffff",
                "game_fill": "#eff6ff",
                "game_border": "#60a5fa",
            }
        if "loser" in name:
            return {
                "cluster_fill": "#fee2e2",
                "cluster_border": "#ef4444",
                "header_fill": "#ef4444",
                "header_font": "#ffffff",
                "game_fill": "#fff1f2",
                "game_border": "#f87171",
            }
        if "play-in" in name:
            return {
                "cluster_fill": "#f3e8ff",
                "cluster_border": "#a855f7",
                "header_fill": "#a855f7",
                "header_font": "#ffffff",
                "game_fill": "#faf5ff",
                "game_border": "#c084fc",
            }
        return {
            "cluster_fill": "#dcfce7",
            "cluster_border": "#22c55e",
            "header_fill": "#22c55e",
            "header_font": "#052e16",
            "game_fill": "#f0fdf4",
            "game_border": "#4ade80",
        }

    @staticmethod
    def _display_round_name(round_name: str) -> str:
        if round_name == "Winners Round 1":
            return "Round 1"
        return round_name

    @staticmethod
    def _wrap_text(text: str, max_chars: int = 28, max_lines: int = 2) -> List[str]:
        words = text.split()
        if not words:
            return [text]
        lines: List[str] = []
        current = words[0]
        for word in words[1:]:
            if len(current) + 1 + len(word) <= max_chars:
                current += " " + word
            else:
                lines.append(current)
                current = word
        lines.append(current)
        if len(lines) > max_lines:
            lines = lines[:max_lines]
            if len(lines[-1]) >= 3:
                lines[-1] = lines[-1][:-3] + "..."
            else:
                lines[-1] = lines[-1] + "..."
        return lines

    @staticmethod
    def _density_tier(game_count: int) -> str:
        if game_count >= 5:
            return "high"
        if game_count >= 3:
            return "mid"
        return "low"

    @staticmethod
    def _tier_metrics(tier: str) -> Dict[str, float]:
        # Tuned for readability while preventing overlap up to 16 teams.
        if tier == "high":
            return {
                "card_h": 80.0,
                "card_gap": 10.0,
                "card_header_h": 22.0,
                "round_title_font": 22.0,
                "game_title_font": 14.0,
                "body_font": 12.0,
                "time_font": 11.0,
                "wrap_chars": 24.0,
            }
        if tier == "mid":
            return {
                "card_h": 88.0,
                "card_gap": 12.0,
                "card_header_h": 23.0,
                "round_title_font": 24.0,
                "game_title_font": 15.0,
                "body_font": 13.0,
                "time_font": 12.0,
                "wrap_chars": 26.0,
            }
        return {
            "card_h": 96.0,
            "card_gap": 14.0,
            "card_header_h": 24.0,
            "round_title_font": 26.0,
            "game_title_font": 16.0,
            "body_font": 14.0,
            "time_font": 13.0,
            "wrap_chars": 28.0,
        }

    def export(self):
        margin_x = 34
        margin_y = 28
        column_gap = 120
        cluster_width = 300
        cluster_pad = 12
        round_header_h = 30
        card_width = cluster_width - (cluster_pad * 2)
        cluster_bottom_pad = 12
        lane_stack_gap = 22

        ordered_rounds = list(self.rounds)
        all_games = [game for rnd in ordered_rounds for game in rnd.games]
        game_by_id = {game.game_id: game for game in all_games}
        depth_cache: Dict[int, int] = {}

        def _depth(game_id: int) -> int:
            if game_id in depth_cache:
                return depth_cache[game_id]
            deps = game_by_id[game_id].depends_on or []
            if not deps:
                depth_cache[game_id] = 0
            else:
                depth_cache[game_id] = max(_depth(dep_id) for dep_id, _ in deps) + 1
            return depth_cache[game_id]

        round_to_games: Dict[str, List[Game]] = {
            rnd.name: sorted(rnd.games, key=lambda g: g.game_id) for rnd in ordered_rounds
        }
        round_depth: Dict[str, int] = {}
        for rnd in ordered_rounds:
            if rnd.games:
                round_depth[rnd.name] = min(_depth(g.game_id) for g in rnd.games)
            else:
                round_depth[rnd.name] = 0

        max_depth = max(round_depth.values(), default=0)
        rounds_by_depth: Dict[int, List[Round]] = {d: [] for d in range(max_depth + 1)}
        for rnd in ordered_rounds:
            rounds_by_depth[round_depth[rnd.name]].append(rnd)

        overall_max_games_in_round = max((len(rnd.games) for rnd in ordered_rounds), default=1)
        lane_gap = min(130.0, 80.0 + max(0, overall_max_games_in_round - 4) * 8.0)

        depth_metrics: Dict[int, Dict[str, float]] = {}
        for depth in range(max_depth + 1):
            max_games = max((len(rnd.games) for rnd in rounds_by_depth.get(depth, [])), default=1)
            depth_metrics[depth] = self._tier_metrics(self._density_tier(max_games))

        def _round_block_h(rnd: Round, depth: int) -> float:
            n = max(1, len(round_to_games[rnd.name]))
            metrics = depth_metrics[depth]
            return n * metrics["card_h"] + max(0, n - 1) * metrics["card_gap"]

        def _round_cluster_h(rnd: Round, depth: int) -> float:
            return round_header_h + cluster_pad + _round_block_h(rnd, depth) + cluster_bottom_pad

        def _stack_height(rounds: List[Round], depth: int) -> float:
            if not rounds:
                return 0.0
            clusters = sum(_round_cluster_h(rnd, depth) for rnd in rounds)
            return clusters + max(0, len(rounds) - 1) * lane_stack_gap

        top_lane_h = 0.0
        bottom_lane_h = 0.0
        for depth in range(max_depth + 1):
            rounds_in_depth = rounds_by_depth.get(depth, [])
            top_rounds = [r for r in rounds_in_depth if self._round_kind(r.name) != "loser"]
            bottom_rounds = [r for r in rounds_in_depth if self._round_kind(r.name) == "loser"]
            top_lane_h = max(top_lane_h, _stack_height(top_rounds, depth))
            bottom_lane_h = max(bottom_lane_h, _stack_height(bottom_rounds, depth))

        dense_metrics = self._tier_metrics(self._density_tier(overall_max_games_in_round))
        top_lane_min = (
            overall_max_games_in_round * dense_metrics["card_h"]
            + max(0, overall_max_games_in_round - 1) * dense_metrics["card_gap"]
        )
        bottom_lane_min_games = max(2, overall_max_games_in_round // 2)
        bottom_lane_min = (
            bottom_lane_min_games * dense_metrics["card_h"]
            + max(0, bottom_lane_min_games - 1) * dense_metrics["card_gap"]
        )
        top_lane_h = max(top_lane_h, top_lane_min)
        bottom_lane_h = max(bottom_lane_h, bottom_lane_min)

        top_lane_y = margin_y + round_header_h + cluster_pad
        bottom_lane_y = top_lane_y + top_lane_h + lane_gap

        round_positions: Dict[str, Dict[str, float]] = {}
        game_boxes: Dict[int, Dict[str, float]] = {}
        max_bottom = 0.0

        for depth in range(max_depth + 1):
            x = margin_x + depth * (cluster_width + column_gap)
            rounds_in_depth = rounds_by_depth.get(depth, [])
            top_rounds = [r for r in rounds_in_depth if self._round_kind(r.name) != "loser"]
            bottom_rounds = [r for r in rounds_in_depth if self._round_kind(r.name) == "loser"]
            metrics = depth_metrics[depth]

            def _place_round_stack(rounds_stack: List[Round], lane_y: float, lane_h: float):
                if not rounds_stack:
                    return
                total_h = _stack_height(rounds_stack, depth)
                cursor = lane_y + max(0.0, (lane_h - total_h) / 2.0)
                for rnd in rounds_stack:
                    games = round_to_games[rnd.name]
                    cluster_h = _round_cluster_h(rnd, depth)
                    cluster_y = cursor
                    games_y_start = cluster_y + round_header_h + cluster_pad
                    for game_idx, game in enumerate(games):
                        y = games_y_start + game_idx * (metrics["card_h"] + metrics["card_gap"])
                        game_boxes[game.game_id] = {
                            "x": x + cluster_pad,
                            "y": y,
                            "w": card_width,
                            "h": metrics["card_h"],
                            "cx": x + cluster_pad + card_width / 2.0,
                            "cy": y + metrics["card_h"] / 2.0,
                            "left": x + cluster_pad,
                            "right": x + cluster_pad + card_width,
                        }

                    round_positions[rnd.name] = {"x": x, "y": cluster_y, "w": cluster_width, "h": cluster_h}
                    nonlocal_max[0] = max(nonlocal_max[0], cluster_y + cluster_h)
                    cursor += cluster_h + lane_stack_gap

            nonlocal_max = [max_bottom]
            _place_round_stack(top_rounds, top_lane_y, top_lane_h)
            _place_round_stack(bottom_rounds, bottom_lane_y, bottom_lane_h)
            max_bottom = nonlocal_max[0]

        svg_w = margin_x + (max_depth + 1) * cluster_width + max(0, max_depth) * column_gap + margin_x
        svg_h = int(max_bottom + margin_y)

        chunks: List[str] = []
        chunks.append(
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{int(svg_w)}" height="{svg_h}" viewBox="0 0 {int(svg_w)} {svg_h}">'
        )
        chunks.append('<defs>')
        chunks.append('<marker id="arrowGreen" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto" markerUnits="strokeWidth">')
        chunks.append('<path d="M0,0 L10,4 L0,8 z" fill="#16a34a"/></marker>')
        chunks.append('<marker id="arrowRed" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto" markerUnits="strokeWidth">')
        chunks.append('<path d="M0,0 L10,4 L0,8 z" fill="#dc2626"/></marker>')
        chunks.append('</defs>')
        chunks.append(f'<rect x="0" y="0" width="{int(svg_w)}" height="{svg_h}" fill="#f8fafc"/>')

        edges_by_pair: Dict[Tuple[int, int], List[Tuple[int, int, str]]] = {}
        for rnd in ordered_rounds:
            for game in rnd.games:
                dst_depth = _depth(game.game_id)
                for dep_game_id, outcome in game.depends_on:
                    src_depth = _depth(dep_game_id)
                    pair = (src_depth, dst_depth)
                    edges_by_pair.setdefault(pair, []).append((dep_game_id, game.game_id, outcome))

        channel_by_edge: Dict[Tuple[int, int], float] = {}
        for pair, edges in edges_by_pair.items():
            edges_sorted = sorted(edges, key=lambda e: (game_boxes[e[0]]["cy"] + game_boxes[e[1]]["cy"]) / 2.0)
            center = (len(edges_sorted) - 1) / 2.0
            for idx, (src_id, dst_id, _) in enumerate(edges_sorted):
                channel_by_edge[(src_id, dst_id)] = (idx - center) * 10.0

        # Draw round containers first so connectors can pass over them but under cards.
        for rnd in ordered_rounds:
            theme = self._round_theme(rnd.name)
            pos = round_positions[rnd.name]
            rx = pos["x"]
            ry = pos["y"]
            rw = pos["w"]
            rh = pos["h"]
            title = escape(self._display_round_name(rnd.name))

            chunks.append(
                f'<rect x="{rx:.1f}" y="{ry:.1f}" width="{rw:.1f}" height="{rh:.1f}" rx="18" ry="18" '
                f'fill="{theme["cluster_fill"]}" stroke="{theme["cluster_border"]}" stroke-width="2"/>'
            )
            chunks.append(
                f'<text x="{rx + 16:.1f}" y="{ry + 31:.1f}" font-family="Helvetica" font-weight="700" '
                f'font-size="{depth_metrics[round_depth[rnd.name]]["round_title_font"]:.0f}">'
                f'{title}</text>'
            )

        # Draw edges over round containers and under game cards.
        for rnd in ordered_rounds:
            for game in rnd.games:
                target = game_boxes.get(game.game_id)
                if not target:
                    continue
                for dep_game_id, outcome in game.depends_on:
                    src = game_boxes.get(dep_game_id)
                    if not src:
                        continue
                    sx = src["right"]
                    sy = src["cy"]
                    tx = target["left"]
                    ty = target["cy"]
                    horizontal_room = max(40.0, tx - sx)
                    base_mid = sx + min(68.0, horizontal_room * 0.42)
                    channel_offset = channel_by_edge.get((dep_game_id, game.game_id), 0.0)
                    mid1 = max(sx + 24.0, min(tx - 24.0, base_mid + channel_offset))
                    color = "#16a34a" if outcome == "W" else "#dc2626"
                    marker = "arrowGreen" if outcome == "W" else "arrowRed"
                    path = f"M {sx:.1f} {sy:.1f} L {mid1:.1f} {sy:.1f} L {mid1:.1f} {ty:.1f} L {tx:.1f} {ty:.1f}"
                    chunks.append(
                        f'<path d="{path}" fill="none" stroke="{color}" stroke-width="2.0" marker-end="url(#{marker})"/>'
                    )

        # Draw game cards on top.
        for rnd in ordered_rounds:
            theme = self._round_theme(rnd.name)
            metrics = depth_metrics[round_depth[rnd.name]]
            card_header_h = metrics["card_header_h"]
            body_font = metrics["body_font"]
            wrap_chars = int(metrics["wrap_chars"])
            ordered_games = sorted(rnd.games, key=lambda g: g.game_id)
            for game in ordered_games:
                box = game_boxes[game.game_id]
                x = box["x"]
                y = box["y"]
                w = box["w"]
                h = box["h"]

                chunks.append(
                    f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="14" ry="14" '
                    f'fill="{theme["game_fill"]}" stroke="{theme["game_border"]}" stroke-width="1.8"/>'
                )
                chunks.append(
                    f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{card_header_h:.1f}" rx="14" ry="14" '
                    f'fill="{theme["header_fill"]}" stroke="none"/>'
                )
                chunks.append(
                    f'<text x="{x + w/2:.1f}" y="{y + 22:.1f}" text-anchor="middle" font-family="Helvetica" '
                    f'font-size="{metrics["game_title_font"]:.0f}" '
                    f'font-weight="700" fill="{theme["header_font"]}">{escape(f"Game {game.game_id}")}</text>'
                )

                y_cursor = y + card_header_h + 18
                for side in [describe_side(game, 0), describe_side(game, 1)]:
                    for line in self._wrap_text(side, max_chars=wrap_chars, max_lines=2):
                        chunks.append(
                            f'<text x="{x + 12:.1f}" y="{y_cursor:.1f}" font-family="Helvetica" font-size="{body_font:.0f}" '
                            f'fill="#111827">{escape(line)}</text>'
                        )
                        y_cursor += (body_font + 2.0)
                    y_cursor += 1

                if game.start_time and game.court:
                    sched = escape(f"{game.start_time.strftime('%I:%M %p')} @ {game.court}")
                    chunks.append(
                        f'<text x="{x + w/2:.1f}" y="{y + h - 10:.1f}" text-anchor="middle" font-family="Helvetica" '
                        f'font-size="{metrics["time_font"]:.0f}" '
                        f'fill="#475569">{sched}</text>'
                    )

        chunks.append("</svg>")
        svg_str = "\n".join(chunks)

        # PNG rendering (requires cairosvg).
        try:
            import cairosvg  # type: ignore

            png_path = f"{self.filename}.png"
            cairosvg.svg2png(bytestring=svg_str.encode("utf-8"), write_to=png_path, dpi=300)
            print(f"Bracket exported as {png_path}")
        except Exception:
            print("Error: PNG export requires cairosvg. Install with: pip install cairosvg")

def run_tournament_visualization(tournament_input: TournamentInput, rounds: List[Round], filename: str = "tournament_bracket"):
    scheduler = Scheduler(tournament_input, rounds)
    scheduler.schedule_games()
    exporter = SvgBracketExporter(rounds, filename=filename)
    exporter.export()

def build_double_elim_to_single_elim(input_data: TournamentInput) -> List[Round]:
    team_count = len(input_data.seeded_teams)

    bracket_builders = {
        7: build_7_team_bracket,
        8: build_8_team_bracket,
        9: build_9_team_bracket,
        10: build_10_team_bracket,
        11: build_11_team_bracket,
        12: build_12_team_bracket,
        13: build_13_team_bracket,
        14: build_14_team_bracket,
        15: build_15_team_bracket,
        16: build_16_team_bracket,
    }

    if team_count not in bracket_builders:
        raise ValueError(f"Unsupported team count: {team_count}. Only 7-16 teams supported.")

    return bracket_builders[team_count](input_data)

def validate_bracket(rounds: List[Round]) -> None:
    games = [g for r in rounds for g in r.games]
    usage: Dict[Tuple[int, str], int] = {}
    for g in games:
        for dep in g.depends_on:
            usage[dep] = usage.get(dep, 0) + 1
    dup = {k: v for k, v in usage.items() if v > 1}
    if dup:
        raise ValueError(
            "Each game’s Winner/Loser must feed forward at most once. Duplicates found: "
            + ", ".join([f"{k[1]}(Game {k[0]}) x{v}" for k, v in dup.items()])
        )


def build_7_team_bracket(input_data: TournamentInput) -> List[Round]:
    teams = input_data.seeded_teams[:]
    rounds = []
    game_id = 1

    # Winners Round 1: seed 1 bye; standard pairings for the remaining teams.
    r_w1 = Round("Winners Round 1")
    g1 = Game(game_id, teams[1], teams[6])  # 2 vs 7
    game_id += 1
    g2 = Game(game_id, teams[2], teams[5])  # 3 vs 6
    game_id += 1
    g3 = Game(game_id, teams[3], teams[4])  # 4 vs 5
    game_id += 1
    r_w1.games.extend([g1, g2, g3])

    # Winners Round 2
    r_w2 = Round("Winners Round 2")
    g4 = Game(game_id, teams[0], None, [(g3.game_id, "W")])  # 1 vs Winner(4/5)
    game_id += 1
    g5 = Game(game_id, None, None, [(g1.game_id, "W"), (g2.game_id, "W")])
    game_id += 1
    r_w2.games.extend([g4, g5])

    # Losers Pre-Round
    r_lpr = Round("Losers Pre-Round")
    g6 = Game(game_id, None, None, [(g1.game_id, "L"), (g2.game_id, "L")])
    game_id += 1
    r_lpr.add_game(g6)

    # Losers Round 1
    r_l1 = Round("Losers Round 1")
    g7 = Game(game_id, None, None, [(g3.game_id, "L"), (g4.game_id, "L")])
    game_id += 1
    g8 = Game(game_id, None, None, [(g6.game_id, "W"), (g5.game_id, "L")])
    game_id += 1
    r_l1.games.extend([g7, g8])

    # Semifinals
    r_semi = Round("Semifinals")
    g9 = Game(game_id, None, None, [(g4.game_id, "W"), (g8.game_id, "W")])
    game_id += 1
    g10 = Game(game_id, None, None, [(g5.game_id, "W"), (g7.game_id, "W")])
    game_id += 1
    r_semi.games.extend([g9, g10])

    # Championship
    r_final = Round("Championship")
    g11 = Game(game_id, None, None, [(g9.game_id, "W"), (g10.game_id, "W")])
    r_final.add_game(g11)

    rounds.extend([r_w1, r_w2, r_lpr, r_l1, r_semi, r_final])
    validate_bracket(rounds)
    return rounds


def build_8_team_bracket(input_data: TournamentInput) -> List[Round]:
    teams = input_data.seeded_teams[:]
    rounds = []
    game_id = 1

    # Seeding order (1 vs 8, 4 vs 5, 3 vs 6, 2 vs 7)
    matchups = [(0, 7), (3, 4), (2, 5), (1, 6)]

    r_w1 = Round("Winners Round 1")
    winners_r1 = []
    for idx1, idx2 in matchups:
        game = Game(game_id, teams[idx1], teams[idx2])
        r_w1.add_game(game)
        winners_r1.append(game)
        game_id += 1

    r_w2 = Round("Winners Round 2")
    winners_r2 = []
    for i in range(0, len(winners_r1), 2):
        game = Game(game_id, None, None, [
            (winners_r1[i].game_id, "W"),
            (winners_r1[i+1].game_id, "W")
        ])
        r_w2.add_game(game)
        winners_r2.append(game)
        game_id += 1

    r_l1 = Round("Losers Round 1")
    losers_r1 = []
    for i in range(0, len(winners_r1), 2):
        game = Game(game_id, None, None, [
            (winners_r1[i].game_id, "L"),
            (winners_r1[i+1].game_id, "L")
        ])
        r_l1.add_game(game)
        losers_r1.append(game)
        game_id += 1

    r_l2 = Round("Losers Round 2")
    losers_r2 = []
    for i in range(len(losers_r1)):
        game = Game(game_id, None, None, [
            (losers_r1[i].game_id, "W"),
            (winners_r2[i].game_id, "L")
        ])
        r_l2.add_game(game)
        losers_r2.append(game)
        game_id += 1

    r_semi = Round("Semifinals")
    semi_1 = Game(game_id, None, None, [
        (winners_r2[0].game_id, "W"),
        (losers_r2[0].game_id, "W")
    ])
    r_semi.add_game(semi_1)
    game_id += 1

    semi_2 = Game(game_id, None, None, [
        (winners_r2[1].game_id, "W"),
        (losers_r2[1].game_id, "W")
    ])
    r_semi.add_game(semi_2)
    game_id += 1

    r_final = Round("Championship")
    final = Game(game_id, None, None, [
        (semi_1.game_id, "W"),
        (semi_2.game_id, "W")
    ])
    r_final.add_game(final)

    rounds.extend([r_w1, r_w2, r_l1, r_l2, r_semi, r_final])
    validate_bracket(rounds)
    return rounds

def build_9_team_bracket(input_data: TournamentInput) -> List[Round]:
    teams = input_data.seeded_teams[:]
    rounds = []
    game_id = 1

    # Play-In
    r_playin = Round("Play-In")
    g1 = Game(game_id, teams[7], teams[8])  # Seed 8 vs 9
    r_playin.add_game(g1)
    game_id += 1

    # Winners Round 1 — Correct seeding layout
    r_w1 = Round("Winners Round 1")
    g2 = Game(game_id, teams[3], teams[4])  # Seed 4 vs 5
    game_id += 1
    g3 = Game(game_id, teams[1], teams[6])  # Seed 2 vs 7
    game_id += 1
    g4 = Game(game_id, teams[2], teams[5])  # Seed 3 vs 6
    game_id += 1
    g5 = Game(game_id, teams[0], None, [(1, "W")])  # Seed 1 vs Winner of G1
    game_id += 1
    r_w1.games.extend([g2, g3, g4, g5])

    # Winners Quarterfinals
    r_w2 = Round("Winners Quarterfinals")
    g6 = Game(game_id, None, None, [(g2.game_id, "W"), (g3.game_id, "W")])  # Top path (Seeds 2/4)
    game_id += 1
    g7 = Game(game_id, None, None, [(g4.game_id, "W"), (g5.game_id, "W")])  # Bottom path (Seed 1 vs 3/6)
    game_id += 1
    r_w2.games.extend([g6, g7])

    # Losers Pre-Round
    r_lpr = Round("Losers Pre-Round")
    g8 = Game(game_id, None, None, [(1, "L"), (g2.game_id, "L")])  # Loser of Play-In vs Loser G2
    game_id += 1
    r_lpr.add_game(g8)

    # Losers Round 1
    r_l1 = Round("Losers Round 1")
    g9 = Game(game_id, None, None, [(g3.game_id, "L"), (g4.game_id, "L")])  # Loser G3 vs Loser G4
    game_id += 1
    g10 = Game(game_id, None, None, [(g8.game_id, "W"), (g5.game_id, "L")])  # Winner G8 vs Loser G5
    game_id += 1
    r_l1.games.extend([g9, g10])

    # Losers Round 2
    r_l2 = Round("Losers Round 2")
    g11 = Game(game_id, None, None, [(g9.game_id, "W"), (g6.game_id, "L")])  # Winner G9 vs Loser G6
    game_id += 1
    g12 = Game(game_id, None, None, [(g10.game_id, "W"), (g7.game_id, "L")])  # Winner G10 vs Loser G7
    game_id += 1
    r_l2.games.extend([g11, g12])

    # Semifinals — Single Elimination
    r_semi = Round("Semifinals")
    g13 = Game(game_id, None, None, [(g6.game_id, "W"), (g12.game_id, "W")])
    game_id += 1
    g14 = Game(game_id, None, None, [(g7.game_id, "W"), (g11.game_id, "W")])
    game_id += 1
    r_semi.games.extend([g13, g14])

    # Final
    r_final = Round("Championship")
    g15 = Game(game_id, None, None, [(g13.game_id, "W"), (g14.game_id, "W")])
    r_final.add_game(g15)

    rounds.extend([r_playin, r_w1, r_w2, r_lpr, r_l1, r_l2, r_semi, r_final])
    validate_bracket(rounds)
    return rounds

def build_10_team_bracket(input_data: TournamentInput) -> List[Round]:
    teams = input_data.seeded_teams[:]
    rounds = []
    game_id = 1

    # Play-In Round
    r_playin = Round("Play-In")
    g1 = Game(game_id, teams[6], teams[9])  # Seed 7 vs 10
    game_id += 1
    g2 = Game(game_id, teams[7], teams[8])  # Seed 8 vs 9
    game_id += 1
    r_playin.games.extend([g1, g2])

    # Winners Round 1
    r_w1 = Round("Winners Round 1")
    g3 = Game(game_id, teams[3], teams[4])  # Seed 4 vs 5
    game_id += 1
    g4 = Game(game_id, teams[2], teams[5])  # Seed 3 vs 6
    game_id += 1
    g5 = Game(game_id, teams[1], None, [(g1.game_id, "W")])  # Seed 2 vs Winner of G1
    game_id += 1
    g6 = Game(game_id, teams[0], None, [(g2.game_id, "W")])  # Seed 1 vs Winner of G2
    game_id += 1
    r_w1.games.extend([g3, g4, g5, g6])

    # Winners Quarterfinals
    r_w2 = Round("Winners Quarterfinals")
    # Winners Quarterfinals (corrected for seeding balance)
    g7 = Game(game_id, None, None, [(g5.game_id, "W"), (g3.game_id, "W")])  # Seed 2 path
    game_id += 1
    g8 = Game(game_id, None, None, [(g6.game_id, "W"), (g4.game_id, "W")])  # Seed 1 path
    game_id += 1
    r_w2.games.extend([g7, g8])

    # Losers Pre-Round
    r_lpr = Round("Losers Pre-Round")
    g9 = Game(game_id, None, None, [(g1.game_id, "L"), (g3.game_id, "L")])  # Loser G1 vs Loser G3
    game_id += 1
    g10 = Game(game_id, None, None, [(g2.game_id, "L"), (g4.game_id, "L")])  # Loser G2 vs Loser G4
    game_id += 1
    r_lpr.games.extend([g9, g10])

    # Losers Round 1
    r_l1 = Round("Losers Round 1")
    g11 = Game(game_id, None, None, [(g9.game_id, "W"), (g5.game_id, "L")])
    game_id += 1
    g12 = Game(game_id, None, None, [(g10.game_id, "W"), (g6.game_id, "L")])
    game_id += 1
    r_l1.games.extend([g11, g12])

    # Losers Round 2
    r_l2 = Round("Losers Round 2")
    g13 = Game(game_id, None, None, [(g11.game_id, "W"), (g7.game_id, "L")])
    game_id += 1
    g14 = Game(game_id, None, None, [(g12.game_id, "W"), (g8.game_id, "L")])
    game_id += 1
    r_l2.games.extend([g13, g14])

    # Semifinals (Single Elimination)
    r_semi = Round("Semifinals")
    g15 = Game(game_id, None, None, [(g7.game_id, "W"), (g14.game_id, "W")])
    game_id += 1
    g16 = Game(game_id, None, None, [(g8.game_id, "W"), (g13.game_id, "W")])
    game_id += 1
    r_semi.games.extend([g15, g16])

    # Final
    r_final = Round("Championship")
    g17 = Game(game_id, None, None, [(g15.game_id, "W"), (g16.game_id, "W")])
    r_final.add_game(g17)

    rounds.extend([r_playin, r_w1, r_w2, r_lpr, r_l1, r_l2, r_semi, r_final])
    validate_bracket(rounds)
    return rounds


def build_11_team_bracket(input_data: TournamentInput) -> List[Round]:
    teams = input_data.seeded_teams[:]  # expects 11 teams, seeded 1..11 at indices 0..10
    rounds: List[Round] = []
    gid = 1

    # ---------------------------
    # Play-In (3 games): (6v11), (7v10), (8v9)
    # ---------------------------
    r_pin = Round("Play-In")
    p1 = Game(gid, teams[5], teams[10]); gid += 1   # 6 vs 11
    p2 = Game(gid, teams[6], teams[9]);  gid += 1   # 7 vs 10
    p3 = Game(gid, teams[7], teams[8]);  gid += 1   # 8 vs 9
    r_pin.games.extend([p1, p2, p3])

    # ---------------------------
    # Winners Round 1 (4 games) — keep #1 and #2 opposite
    # Pairing: 1 vs W(P3), 4 vs 5, 2 vs W(P2), 3 vs W(P1)
    # ---------------------------
    r_w1 = Round("Winners Round 1")
    w1 = Game(gid, teams[0], None, [(p3.game_id, "W")]); gid += 1
    w2 = Game(gid, teams[3], teams[4]);                gid += 1
    w3 = Game(gid, teams[1], None, [(p2.game_id, "W")]); gid += 1
    w4 = Game(gid, teams[2], None, [(p1.game_id, "W")]); gid += 1
    r_w1.games.extend([w1, w2, w3, w4])

    # ---------------------------
    # Winners Round 2 (2 games)
    # ---------------------------
    r_w2 = Round("Winners Round 2")
    w5 = Game(gid, None, None, [(w1.game_id, "W"), (w2.game_id, "W")]); gid += 1
    w6 = Game(gid, None, None, [(w3.game_id, "W"), (w4.game_id, "W")]); gid += 1
    r_w2.games.extend([w5, w6])

    # ---------------------------
    # Losers Pre-Round (reduce 3 play-in losers to 2)
    # LPR1: L(P2) vs L(P3).  L(P1) waits for L1.
    # ---------------------------
    r_lpr = Round("Losers Pre-Round")
    lpr1 = Game(gid, None, None, [(p2.game_id, "L"), (p3.game_id, "L")]); gid += 1
    r_lpr.add_game(lpr1)

    # ---------------------------
    # Losers Round 1 (3 games) — consume all 4 WR1 losers and the 3 play-in losers
    # L1a: W(LPR1) vs L(W2)
    # L1b: L(P1)   vs L(W1)
    # L1c: L(W3)   vs L(W4)
    # ---------------------------
    r_l1 = Round("Losers Round 1")
    l1a = Game(gid, None, None, [(lpr1.game_id, "W"), (w2.game_id, "L")]); gid += 1
    l1b = Game(gid, None, None, [(p1.game_id, "L"), (w1.game_id, "L")]);   gid += 1
    l1c = Game(gid, None, None, [(w3.game_id, "L"), (w4.game_id, "L")]);   gid += 1
    r_l1.games.extend([l1a, l1b, l1c])

    # ---------------------------
    # Losers Round 2 (2 games)
    # L2a: W(L1a) vs W(L1b)
    # L2b: W(L1c) vs L(W5)
    # ---------------------------
    r_l2 = Round("Losers Round 2")
    l2a = Game(gid, None, None, [(l1a.game_id, "W"), (l1b.game_id, "W")]); gid += 1
    l2b = Game(gid, None, None, [(l1c.game_id, "W"), (w5.game_id, "L")]);  gid += 1
    r_l2.games.extend([l2a, l2b])

    # ---------------------------
    # Losers Round 3 (1 game)
    # L3a: W(L2a) vs L(W6)
    # ---------------------------
    r_l3 = Round("Losers Round 3")
    l3a = Game(gid, None, None, [(l2a.game_id, "W"), (w6.game_id, "L")]); gid += 1
    r_l3.add_game(l3a)

    # ---------------------------
    # Semifinals (single-elimination from here)
    # S1: W(W5) vs W(L2b)
    # S2: W(W6) vs W(L3a)
    # ---------------------------
    r_semi = Round("Semifinals")
    s1 = Game(gid, None, None, [(w5.game_id, "W"), (l2b.game_id, "W")]); gid += 1
    s2 = Game(gid, None, None, [(w6.game_id, "W"), (l3a.game_id, "W")]); gid += 1
    r_semi.games.extend([s1, s2])

    # ---------------------------
    # Championship (no reset; losers are out at semis)
    # ---------------------------
    r_final = Round("Championship")
    fin = Game(gid, None, None, [(s1.game_id, "W"), (s2.game_id, "W")])
    r_final.add_game(fin)

    rounds.extend([r_pin, r_w1, r_w2, r_lpr, r_l1, r_l2, r_l3, r_semi, r_final])
    validate_bracket(rounds)
    return rounds



def build_12_team_bracket(input_data: TournamentInput) -> List[Round]:
    teams = input_data.seeded_teams[:]
    rounds = []
    game_id = 1

    # Play-In Round (Seeds 5–12)
    r_playin = Round("Play-In")
    g1 = Game(game_id, teams[4], teams[11])  # 5 vs 12
    game_id += 1
    g2 = Game(game_id, teams[5], teams[10])  # 6 vs 11
    game_id += 1
    g3 = Game(game_id, teams[6], teams[9])   # 7 vs 10
    game_id += 1
    g4 = Game(game_id, teams[7], teams[8])   # 8 vs 9
    game_id += 1
    r_playin.games.extend([g1, g2, g3, g4])

    # Winners Round 1 (Seeds 1–4 vs Play-In Winners)
    r_w1 = Round("Winners Round 1")
    g5 = Game(game_id, teams[0], None, [(g1.game_id, "W")])  # 1 vs W1
    game_id += 1
    g6 = Game(game_id, teams[3], None, [(g2.game_id, "W")])  # 4 vs W2
    game_id += 1
    g7 = Game(game_id, teams[1], None, [(g3.game_id, "W")])  # 2 vs W3
    game_id += 1
    g8 = Game(game_id, teams[2], None, [(g4.game_id, "W")])  # 3 vs W4
    game_id += 1
    r_w1.games.extend([g5, g6, g7, g8])

    # Winners Round 2
    r_w2 = Round("Winners Quarterfinals")
    g9 = Game(game_id, None, None, [(g5.game_id, "W"), (g6.game_id, "W")])
    game_id += 1
    g10 = Game(game_id, None, None, [(g7.game_id, "W"), (g8.game_id, "W")])
    game_id += 1
    r_w2.games.extend([g9, g10])

    # Losers Round 1 (Play-In Losers)
    r_l1 = Round("Losers Round 1")
    g11 = Game(game_id, None, None, [(g1.game_id, "L"), (g2.game_id, "L")])
    game_id += 1
    g12 = Game(game_id, None, None, [(g3.game_id, "L"), (g4.game_id, "L")])
    game_id += 1
    r_l1.games.extend([g11, g12])

    # Losers Round 2 (Winners Round 1 Losers vs L1 Winners)
    r_l2 = Round("Losers Round 2")
    g13 = Game(game_id, None, None, [(g5.game_id, "L"), (g11.game_id, "W")])
    game_id += 1
    g14 = Game(game_id, None, None, [(g6.game_id, "L"), (g12.game_id, "W")])
    game_id += 1
    g15 = Game(game_id, None, None, [(g7.game_id, "L"), (g13.game_id, "W")])
    game_id += 1
    g16 = Game(game_id, None, None, [(g8.game_id, "L"), (g14.game_id, "W")])
    game_id += 1
    r_l2.games.extend([g13, g14, g15, g16])

    # Losers Quarterfinals
    r_lq = Round("Losers Quarterfinals")
    g17 = Game(game_id, None, None, [(g9.game_id, "L"), (g15.game_id, "W")])
    game_id += 1
    g18 = Game(game_id, None, None, [(g10.game_id, "L"), (g16.game_id, "W")])
    game_id += 1
    r_lq.games.extend([g17, g18])

    # Semifinals (Single Elimination starts here)
    r_semi = Round("Semifinals")
    g19 = Game(game_id, None, None, [(g9.game_id, "W"), (g17.game_id, "W")])
    game_id += 1
    g20 = Game(game_id, None, None, [(g10.game_id, "W"), (g18.game_id, "W")])
    game_id += 1
    r_semi.games.extend([g19, g20])

    # Championship
    r_final = Round("Championship")
    g21 = Game(game_id, None, None, [(g19.game_id, "W"), (g20.game_id, "W")])
    game_id += 1
    r_final.games.append(g21)

    rounds.extend([
        r_playin, r_w1, r_w2,
        r_l1, r_l2, r_lq,
        r_semi, r_final
    ])
    validate_bracket(rounds)
    return rounds



def build_13_team_bracket(input_data: TournamentInput) -> List[Round]:
    teams = input_data.seeded_teams[:]
    rounds = []
    game_id = 1

    # ---------------------------
    # Play-In Round (5 games): Seeds 4–13
    # ---------------------------
    r_playin = Round("Play-In")
    g1  = Game(game_id, teams[3], teams[12])  # 4 vs 13
    game_id += 1
    g2  = Game(game_id, teams[4], teams[11])  # 5 vs 12
    game_id += 1
    g3  = Game(game_id, teams[5], teams[10])  # 6 vs 11
    game_id += 1
    g4  = Game(game_id, teams[6], teams[9])   # 7 vs 10
    game_id += 1
    g5  = Game(game_id, teams[7], teams[8])   # 8 vs 9
    game_id += 1
    r_playin.games.extend([g1, g2, g3, g4, g5])

    # ---------------------------
    # Winners Round 1 (4 games) – keep #1 and #2 opposite
    # ---------------------------
    r_w1 = Round("Winners Round 1")
    g6  = Game(game_id, teams[0], None, [(g5.game_id, "W")])          # 1 vs W(G5) [8/9]
    game_id += 1
    g7  = Game(game_id, teams[1], None, [(g4.game_id, "W")])          # 2 vs W(G4) [7/10]
    game_id += 1
    g8  = Game(game_id, teams[2], None, [(g3.game_id, "W")])          # 3 vs W(G3) [6/11]
    game_id += 1
    g9  = Game(game_id, None, None, [(g1.game_id, "W"), (g2.game_id, "W")])  # W(G1) vs W(G2) [4/13 vs 5/12]
    game_id += 1
    r_w1.games.extend([g6, g7, g8, g9])

    # ---------------------------
    # Winners Quarterfinals – split 1 & 2 into different halves
    # ---------------------------
    r_w2 = Round("Winners Quarterfinals")
    g10 = Game(game_id, None, None, [(g6.game_id, "W"), (g9.game_id, "W")])  # Seed 1 half
    game_id += 1
    g11 = Game(game_id, None, None, [(g7.game_id, "W"), (g8.game_id, "W")])  # Seed 2 half
    game_id += 1
    r_w2.games.extend([g10, g11])

    # ---------------------------
    # Losers Pre-Round (1 game) – reduce 5 play-in losers → 4
    # ---------------------------
    r_lpr = Round("Losers Pre-Round")
    g12 = Game(game_id, None, None, [(g4.game_id, "L"), (g5.game_id, "L")])  # L(G4) vs L(G5)
    game_id += 1
    r_lpr.add_game(g12)

    # ---------------------------
    # Losers Round 1 (4 games) – each WR1 loser vs (play-in loser pool)
    # Pool = L(G1), L(G2), L(G3), W(G12)
    # ---------------------------
    r_l1 = Round("Losers Round 1")
    g13 = Game(game_id, None, None, [(g6.game_id, "L"), (g1.game_id, "L")])   # L(G6) vs L(G1)
    game_id += 1
    g14 = Game(game_id, None, None, [(g7.game_id, "L"), (g2.game_id, "L")])   # L(G7) vs L(G2)
    game_id += 1
    g15 = Game(game_id, None, None, [(g8.game_id, "L"), (g3.game_id, "L")])   # L(G8) vs L(G3)
    game_id += 1
    g16 = Game(game_id, None, None, [(g9.game_id, "L"), (g12.game_id, "W")])  # L(G9) vs W(G12)
    game_id += 1
    r_l1.games.extend([g13, g14, g15, g16])

    # ---------------------------
    # Losers Round 2 (consolidation, 2 games) – 4 → 2
    # ---------------------------
    r_l2 = Round("Losers Round 2")
    g17 = Game(game_id, None, None, [(g13.game_id, "W"), (g14.game_id, "W")])
    game_id += 1
    g18 = Game(game_id, None, None, [(g15.game_id, "W"), (g16.game_id, "W")])
    game_id += 1
    r_l2.games.extend([g17, g18])

    # ---------------------------
    # Losers Quarterfinals (2 games) – meet losers from Winners QFs
    # ---------------------------
    r_lq = Round("Losers Quarterfinals")
    g19 = Game(game_id, None, None, [(g17.game_id, "W"), (g10.game_id, "L")])
    game_id += 1
    g20 = Game(game_id, None, None, [(g18.game_id, "W"), (g11.game_id, "L")])
    game_id += 1
    r_lq.games.extend([g19, g20])

    # ---------------------------
    # Semifinals (Single Elimination starts here)
    # ---------------------------
    r_semi = Round("Semifinals")
    g21 = Game(game_id, None, None, [(g10.game_id, "W"), (g19.game_id, "W")])
    game_id += 1
    g22 = Game(game_id, None, None, [(g11.game_id, "W"), (g20.game_id, "W")])
    game_id += 1
    r_semi.games.extend([g21, g22])

    # ---------------------------
    # Championship (Single Elimination)
    # ---------------------------
    r_final = Round("Championship")
    g23 = Game(game_id, None, None, [(g21.game_id, "W"), (g22.game_id, "W")])
    game_id += 1
    r_final.add_game(g23)

    rounds.extend([r_playin, r_w1, r_w2, r_lpr, r_l1, r_l2, r_lq, r_semi, r_final])
    validate_bracket(rounds)
    return rounds


def build_14_team_bracket(input_data: TournamentInput) -> List[Round]:
    teams = input_data.seeded_teams[:]
    rounds = []
    game_id = 1

    # ---------------------------
    # Winners Round 1 (6 games) – Seeds 1 & 2 have byes
    # Pairings keep 1 and 2 on opposite halves downstream
    # ---------------------------
    r_w1 = Round("Winners Round 1")
    g1  = Game(game_id, teams[7], teams[8])    # 8 vs 9
    game_id += 1
    g2  = Game(game_id, teams[4], teams[11])   # 5 vs 12
    game_id += 1
    g3  = Game(game_id, teams[3], teams[12])   # 4 vs 13
    game_id += 1
    g4  = Game(game_id, teams[5], teams[10])   # 6 vs 11
    game_id += 1
    g5  = Game(game_id, teams[6], teams[9])    # 7 vs 10
    game_id += 1
    g6  = Game(game_id, teams[2], teams[13])   # 3 vs 14
    game_id += 1
    r_w1.games.extend([g1, g2, g3, g4, g5, g6])

    # ---------------------------
    # Winners Quarterfinals (4 games)
    # Seeds 1 & 2 enter here, on opposite halves
    # ---------------------------
    r_w2 = Round("Winners Quarterfinals")
    g7  = Game(game_id, teams[0], None, [(g1.game_id, "W")])           # 1 vs W(g1) [8/9]
    game_id += 1
    g8  = Game(game_id, None, None, [(g2.game_id, "W"), (g3.game_id, "W")])  # W(g2) vs W(g3) [5/12 vs 4/13]
    game_id += 1
    g9  = Game(game_id, teams[1], None, [(g5.game_id, "W")])           # 2 vs W(g5) [7/10]
    game_id += 1
    g10 = Game(game_id, None, None, [(g4.game_id, "W"), (g6.game_id, "W")])  # W(g4) vs W(g6) [6/11 vs 3/14]
    game_id += 1
    r_w2.games.extend([g7, g8, g9, g10])

    # ---------------------------
    # Winners Semifinals (2 games)
    # ---------------------------
    r_w3 = Round("Winners Semifinals")
    g11 = Game(game_id, None, None, [(g7.game_id, "W"), (g8.game_id, "W")])   # Seed 1 half
    game_id += 1
    g12 = Game(game_id, None, None, [(g9.game_id, "W"), (g10.game_id, "W")])  # Seed 2 half
    game_id += 1
    r_w3.games.extend([g11, g12])

    # ---------------------------
    # Losers Pre-Round (2 games)
    # We have 6 losers from Winners R1; reduce 6 -> 4 so L1 can be 4 games
    # ---------------------------
    r_lpr = Round("Losers Pre-Round")
    g13 = Game(game_id, None, None, [(g1.game_id, "L"), (g2.game_id, "L")])
    game_id += 1
    g14 = Game(game_id, None, None, [(g3.game_id, "L"), (g4.game_id, "L")])
    game_id += 1
    r_lpr.games.extend([g13, g14])
    # The remaining two losers from W R1 (L(g5), L(g6)) wait for L1

    # ---------------------------
    # Losers Round 1 (4 games)
    #  - The two W(LPR) join the two idle W R1 losers
    #  - Four losers from Winners QFs (g7..g10) drop in next round (L2)
    # ---------------------------
    r_l1 = Round("Losers Round 1")
    g15 = Game(game_id, None, None, [(g13.game_id, "W"), (g7.game_id, "L")])   # W(LPR1) vs L(g7)
    game_id += 1
    g16 = Game(game_id, None, None, [(g14.game_id, "W"), (g8.game_id, "L")])   # W(LPR2) vs L(g8)
    game_id += 1
    g17 = Game(game_id, None, None, [(g5.game_id, "L"), (g9.game_id, "L")])    # L(g5) vs L(g9)
    game_id += 1
    g18 = Game(game_id, None, None, [(g6.game_id, "L"), (g10.game_id, "L")])   # L(g6) vs L(g10)
    game_id += 1
    r_l1.games.extend([g15, g16, g17, g18])

    # ---------------------------
    # Losers Round 2 (2 games) – consolidate 4 -> 2
    # ---------------------------
    r_l2 = Round("Losers Round 2")
    g19 = Game(game_id, None, None, [(g15.game_id, "W"), (g17.game_id, "W")])
    game_id += 1
    g20 = Game(game_id, None, None, [(g16.game_id, "W"), (g18.game_id, "W")])
    game_id += 1
    r_l2.games.extend([g19, g20])

    # ---------------------------
    # Losers Quarterfinals (2 games) – meet losers of Winners Semifinals
    # ---------------------------
    r_lq = Round("Losers Quarterfinals")
    g21 = Game(game_id, None, None, [(g19.game_id, "W"), (g11.game_id, "L")])
    game_id += 1
    g22 = Game(game_id, None, None, [(g20.game_id, "W"), (g12.game_id, "L")])
    game_id += 1
    r_lq.games.extend([g21, g22])

    # ---------------------------
    # Semifinals (Single Elimination starts here)
    # ---------------------------
    r_semi = Round("Semifinals")
    g23 = Game(game_id, None, None, [(g11.game_id, "W"), (g21.game_id, "W")])
    game_id += 1
    g24 = Game(game_id, None, None, [(g12.game_id, "W"), (g22.game_id, "W")])
    game_id += 1
    r_semi.games.extend([g23, g24])

    # ---------------------------
    # Championship (Single Elimination)
    # ---------------------------
    r_final = Round("Championship")
    g25 = Game(game_id, None, None, [(g23.game_id, "W"), (g24.game_id, "W")])
    game_id += 1
    r_final.add_game(g25)

    rounds.extend([r_w1, r_w2, r_w3, r_lpr, r_l1, r_l2, r_lq, r_semi, r_final])
    validate_bracket(rounds)
    return rounds

def build_15_team_bracket(input_data: TournamentInput) -> List[Round]:
    teams = input_data.seeded_teams[:]
    rounds = []
    game_id = 1

    # ---------------------------
    # Winners Round 1 (7 games) — Seed 1 has a bye to next round
    # ---------------------------
    r_w1 = Round("Winners Round 1")
    g1  = Game(game_id, teams[7], teams[8])     # 8 vs 9
    game_id += 1
    g2  = Game(game_id, teams[4], teams[11])    # 5 vs 12
    game_id += 1
    g3  = Game(game_id, teams[3], teams[12])    # 4 vs 13
    game_id += 1
    g4  = Game(game_id, teams[5], teams[10])    # 6 vs 11
    game_id += 1
    g5  = Game(game_id, teams[6], teams[9])     # 7 vs 10
    game_id += 1
    g6  = Game(game_id, teams[2], teams[13])    # 3 vs 14
    game_id += 1
    g7  = Game(game_id, teams[1], teams[14])    # 2 vs 15
    game_id += 1
    r_w1.games.extend([g1, g2, g3, g4, g5, g6, g7])

    # ---------------------------
    # Winners Quarterfinals (4 games) — Seed 1 enters, split halves
    # ---------------------------
    r_w2 = Round("Winners Quarterfinals")
    g8  = Game(game_id, teams[0], None, [(g1.game_id, "W")])  # 1 vs W(g1)
    game_id += 1
    g9  = Game(game_id, None, None, [(g3.game_id, "W"), (g2.game_id, "W")])  # W(g3) vs W(g2)
    game_id += 1
    g10 = Game(game_id, None, None, [(g6.game_id, "W"), (g5.game_id, "W")])  # W(g6) vs W(g5)
    game_id += 1
    g11 = Game(game_id, None, None, [(g4.game_id, "W"), (g7.game_id, "W")])  # W(g4) vs W(g7)
    game_id += 1
    r_w2.games.extend([g8, g9, g10, g11])

    # ---------------------------
    # Winners Semifinals (2 games) — keep #1 and #2 opposite
    # ---------------------------
    r_w3 = Round("Winners Semifinals")
    g12 = Game(game_id, None, None, [(g8.game_id, "W"), (g9.game_id, "W")])   # Seed 1 half
    game_id += 1
    g13 = Game(game_id, None, None, [(g10.game_id, "W"), (g11.game_id, "W")]) # Seed 2 half
    game_id += 1
    r_w3.games.extend([g12, g13])

    # ---------------------------
    # Losers Pre-Round (3 games) — reduce 6 initial W-R1 losers to 3
    # ---------------------------
    r_lpr = Round("Losers Pre-Round")
    g14 = Game(game_id, None, None, [(g1.game_id, "L"), (g2.game_id, "L")])   # L(g1) vs L(g2)
    game_id += 1
    g15 = Game(game_id, None, None, [(g3.game_id, "L"), (g4.game_id, "L")])   # L(g3) vs L(g4)
    game_id += 1
    g16 = Game(game_id, None, None, [(g5.game_id, "L"), (g6.game_id, "L")])   # L(g5) vs L(g6)
    game_id += 1
    r_lpr.games.extend([g14, g15, g16])
    # Note: L(g7) waits and drops in L1 (still a losers side entry)

    # ---------------------------
    # Losers Round 1 (4 games) — each is loser vs loser
    # ---------------------------
    r_l1 = Round("Losers Round 1")
    g17 = Game(game_id, None, None, [(g14.game_id, "W"), (g8.game_id, "L")])  # W(LPR) vs L(g8)
    game_id += 1
    g18 = Game(game_id, None, None, [(g15.game_id, "W"), (g9.game_id, "L")])  # W(LPR) vs L(g9)
    game_id += 1
    g19 = Game(game_id, None, None, [(g16.game_id, "W"), (g10.game_id, "L")]) # W(LPR) vs L(g10)
    game_id += 1
    g20 = Game(game_id, None, None, [(g7.game_id, "L"), (g11.game_id, "L")])  # L(g7) vs L(g11)
    game_id += 1
    r_l1.games.extend([g17, g18, g19, g20])

    # ---------------------------
    # Losers Round 2 (2 games) — consolidate 4 -> 2
    # ---------------------------
    r_l2 = Round("Losers Round 2")
    g21 = Game(game_id, None, None, [(g17.game_id, "W"), (g19.game_id, "W")])
    game_id += 1
    g22 = Game(game_id, None, None, [(g18.game_id, "W"), (g20.game_id, "W")])
    game_id += 1
    r_l2.games.extend([g21, g22])

    # ---------------------------
    # Losers Quarterfinals (2 games) — meet losers of Winners SFs
    # ---------------------------
    r_lq = Round("Losers Quarterfinals")
    g23 = Game(game_id, None, None, [(g21.game_id, "W"), (g12.game_id, "L")])
    game_id += 1
    g24 = Game(game_id, None, None, [(g22.game_id, "W"), (g13.game_id, "L")])
    game_id += 1
    r_lq.games.extend([g23, g24])

    # ---------------------------
    # Semifinals (Single Elimination starts here)
    # ---------------------------
    r_semi = Round("Semifinals")
    g25 = Game(game_id, None, None, [(g12.game_id, "W"), (g23.game_id, "W")])
    game_id += 1
    g26 = Game(game_id, None, None, [(g13.game_id, "W"), (g24.game_id, "W")])
    game_id += 1
    r_semi.games.extend([g25, g26])

    # ---------------------------
    # Championship (Single Elimination)
    # ---------------------------
    r_final = Round("Championship")
    g27 = Game(game_id, None, None, [(g25.game_id, "W"), (g26.game_id, "W")])
    game_id += 1
    r_final.add_game(g27)

    rounds.extend([r_w1, r_w2, r_w3, r_lpr, r_l1, r_l2, r_lq, r_semi, r_final])
    validate_bracket(rounds)
    return rounds

def build_16_team_bracket(input_data: TournamentInput) -> List[Round]:
    teams = input_data.seeded_teams[:]
    rounds = []
    game_id = 1

    # ---------------------------
    # Winners Round 1 (8 games) — standard 16-team seeding
    # ---------------------------
    r_w1 = Round("Winners Round 1")
    g1  = Game(game_id, teams[0],  teams[15]); game_id += 1  # 1 vs 16
    g2  = Game(game_id, teams[7],  teams[8]);  game_id += 1  # 8 vs 9
    g3  = Game(game_id, teams[4],  teams[11]); game_id += 1  # 5 vs 12
    g4  = Game(game_id, teams[3],  teams[12]); game_id += 1  # 4 vs 13
    g5  = Game(game_id, teams[2],  teams[13]); game_id += 1  # 3 vs 14
    g6  = Game(game_id, teams[5],  teams[10]); game_id += 1  # 6 vs 11
    g7  = Game(game_id, teams[6],  teams[9]);  game_id += 1  # 7 vs 10
    g8  = Game(game_id, teams[1],  teams[14]); game_id += 1  # 2 vs 15
    r_w1.games.extend([g1, g2, g3, g4, g5, g6, g7, g8])

    # ---------------------------
    # Winners Quarterfinals (4 games)
    # Top half: (g1 vs g2) and (g3 vs g4)
    # Bottom half: (g5 vs g6) and (g7 vs g8)
    # ---------------------------
    r_w2 = Round("Winners Quarterfinals")
    g9  = Game(game_id, None, None, [(g1.game_id, "W"), (g2.game_id, "W")]); game_id += 1
    g10 = Game(game_id, None, None, [(g3.game_id, "W"), (g4.game_id, "W")]); game_id += 1
    g11 = Game(game_id, None, None, [(g5.game_id, "W"), (g6.game_id, "W")]); game_id += 1
    g12 = Game(game_id, None, None, [(g7.game_id, "W"), (g8.game_id, "W")]); game_id += 1
    r_w2.games.extend([g9, g10, g11, g12])

    # ---------------------------
    # Winners Semifinals (2 games)
    # Keep #1 and #2 on opposite halves
    # ---------------------------
    r_w3 = Round("Winners Semifinals")
    g13 = Game(game_id, None, None, [(g9.game_id, "W"), (g10.game_id, "W")]); game_id += 1
    g14 = Game(game_id, None, None, [(g11.game_id, "W"), (g12.game_id, "W")]); game_id += 1
    r_w3.games.extend([g13, g14])

    # ---------------------------
    # Losers Round 1 (4 games)
    # Pair WR1 losers to avoid rematches and balance halves
    # ---------------------------
    r_l1 = Round("Losers Round 1")
    g15 = Game(game_id, None, None, [(g1.game_id, "L"), (g2.game_id, "L")]);  game_id += 1
    g16 = Game(game_id, None, None, [(g3.game_id, "L"), (g4.game_id, "L")]);  game_id += 1
    g17 = Game(game_id, None, None, [(g5.game_id, "L"), (g6.game_id, "L")]);  game_id += 1
    g18 = Game(game_id, None, None, [(g7.game_id, "L"), (g8.game_id, "L")]);  game_id += 1
    r_l1.games.extend([g15, g16, g17, g18])

    # ---------------------------
    # Losers Round 2 (4 games)
    # Each L1 winner meets a loser from Winners QFs
    # ---------------------------
    r_l2 = Round("Losers Round 2")
    g19 = Game(game_id, None, None, [(g15.game_id, "W"), (g9.game_id,  "L")]);  game_id += 1
    g20 = Game(game_id, None, None, [(g16.game_id, "W"), (g10.game_id, "L")]);  game_id += 1
    g21 = Game(game_id, None, None, [(g17.game_id, "W"), (g11.game_id, "L")]);  game_id += 1
    g22 = Game(game_id, None, None, [(g18.game_id, "W"), (g12.game_id, "L")]);  game_id += 1
    r_l2.games.extend([g19, g20, g21, g22])

    # ---------------------------
    # Losers Round 3 (2 games) – consolidate 4 -> 2
    # ---------------------------
    r_l3 = Round("Losers Round 3")
    g23 = Game(game_id, None, None, [(g19.game_id, "W"), (g20.game_id, "W")]); game_id += 1
    g24 = Game(game_id, None, None, [(g21.game_id, "W"), (g22.game_id, "W")]); game_id += 1
    r_l3.games.extend([g23, g24])

    # ---------------------------
    # Losers Quarterfinals (2 games)
    # Each L3 winner meets a loser from Winners Semifinals
    # ---------------------------
    r_lq = Round("Losers Quarterfinals")
    g25 = Game(game_id, None, None, [(g23.game_id, "W"), (g13.game_id, "L")]); game_id += 1
    g26 = Game(game_id, None, None, [(g24.game_id, "W"), (g14.game_id, "L")]); game_id += 1
    r_lq.games.extend([g25, g26])

    # ---------------------------
    # Semifinals (Single Elimination starts here)
    # ---------------------------
    r_semi = Round("Semifinals")
    g27 = Game(game_id, None, None, [(g13.game_id, "W"), (g25.game_id, "W")]); game_id += 1
    g28 = Game(game_id, None, None, [(g14.game_id, "W"), (g26.game_id, "W")]); game_id += 1
    r_semi.games.extend([g27, g28])

    # ---------------------------
    # Championship (Single Elimination)
    # ---------------------------
    r_final = Round("Championship")
    g29 = Game(game_id, None, None, [(g27.game_id, "W"), (g28.game_id, "W")])
    game_id += 1
    r_final.add_game(g29)

    rounds.extend([r_w1, r_w2, r_w3, r_l1, r_l2, r_l3, r_lq, r_semi, r_final])
    validate_bracket(rounds)
    return rounds


if __name__ == "__main__":
    config_path = "tournament_config.json"
    try:
        input_data = load_tournament_input_from_config(config_path)
    except Exception as e:
        print(f"Error loading config '{config_path}': {e}")
        print("Usage: python3 bracket_generator.py")
        sys.exit(1)

    try:
        rounds = build_double_elim_to_single_elim(input_data)
        run_tournament_visualization(input_data, rounds)
        print("Bracket successfully generated.")
    except SchedulingError as e:
        print(f"Scheduling error:\n{e}")
        sys.exit(1)
