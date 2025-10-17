import subprocess
from typing import List, Dict, Tuple, Optional
from datetime import datetime, timedelta
import sys
import math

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
        self.game_finish_times: Dict[int, datetime] = {}
        self.time_slots: List[TimeSlot] = []

        for day in sorted(self.input.day_times.keys()):
            start_str, end_str = self.input.day_times[day]
            start_time = self._parse_time(start_str)
            end_time = self._parse_time(end_str)

            day_offset = timedelta(days=day - 1)
            current = start_time + day_offset
            adjusted_end_time = end_time + day_offset

            while current + timedelta(minutes=self.input.match_duration_minutes) <= adjusted_end_time:
                for court_id in range(1, self.input.num_courts + 1):
                    court = f"Court {court_id}"
                    self.time_slots.append(TimeSlot(day, current, court))
                current += timedelta(minutes=self.input.match_duration_minutes)

        self.time_slots.sort(key=lambda x: (x.day, x.start_time, x.court))

    def _parse_time(self, time_str: str) -> datetime:
        return datetime.strptime(time_str, "%I:%M %p")

    def schedule_games(self):
        scheduled_games = set()
        remaining_games = self.all_games.copy()

        for timeslot in self.time_slots:
            for i, game in enumerate(remaining_games):
                dep_ids = [gid for gid, _ in game.depends_on]
                if all(dep in scheduled_games for dep in dep_ids):
                    start_str, _ = self.input.day_times[timeslot.day]
                    day_start = self._parse_time(start_str) + timedelta(days=timeslot.day - 1)
                    earliest_start = max(
                        [self.game_finish_times.get(dep, day_start) for dep in dep_ids],
                        default=day_start
                    )
                    if timeslot.start_time >= earliest_start:
                        game.start_time = timeslot.start_time
                        game.day = timeslot.day
                        game.court = timeslot.court
                        self.game_finish_times[game.game_id] = timeslot.start_time + timedelta(minutes=self.input.match_duration_minutes)
                        scheduled_games.add(game.game_id)
                        print(
                            f"Scheduled Game {game.game_id}: {describe_matchup(game)} | "
                            f"{timeslot.start_time.strftime('%I:%M %p')} on {timeslot.court} (Day {timeslot.day})"
                        )
                        remaining_games.pop(i)
                        break

        if remaining_games:
            raise Exception("Not all games could be scheduled. Check constraints or increase time/courts.")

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

import subprocess
import io

class GraphvizExporter:
    def __init__(self, rounds: List[Round], filename: str = "tournament_bracket"):
        self.rounds = rounds
        self.filename = filename

    def export_to_png(self):
        def _escape(s: str) -> str:
            return s.replace("\\", "\\\\").replace("\"", "\\\"")

        def _dep_for_side(game: "Game", side_idx: int):
            deps = game.depends_on or []
            if len(deps) >= 2:
                return deps[side_idx]
            if len(deps) == 1:
                if side_idx == 0 and not game.team1:
                    return deps[0]
                if side_idx == 1 and not game.team2 and game.team1:
                    return deps[0]
                if side_idx == 0 and not game.team1 and not game.team2:
                    return deps[0]
            return None

        def _side_text(game: "Game", side_idx: int) -> str:
            if side_idx == 0 and game.team1:
                return _escape(game.team1)
            if side_idx == 1 and game.team2:
                return _escape(game.team2)
            dep = _dep_for_side(game, side_idx)
            if dep:
                dep_id, res = dep
                role = "Winner" if res == "W" else "Loser"
                return f"{role} of Game {dep_id}"
            return "TBD"

        # Build DOT string entirely in memory
        dot_buffer = io.StringIO()
        dot_buffer.write("digraph TournamentBracket {\n")
        dot_buffer.write("rankdir=LR;\n")
        dot_buffer.write("size=\"20,15!\";\n")
        dot_buffer.write("ratio=expand;\n")
        dot_buffer.write("node [shape=box, fontsize=14];\n")

        for rnd in self.rounds:
            safe_id = rnd.name.replace(' ', '_').replace('-', '_')
            dot_buffer.write(f"  subgraph cluster_{safe_id} {{\n")
            dot_buffer.write(f"    label = \"{_escape(rnd.name)}\";\n")
            dot_buffer.write("    style=rounded;\n")

            for game in rnd.games:
                a = _side_text(game, 0)
                b = _side_text(game, 1)
                label = f"Game {game.game_id}\\n{a} vs {b}\\n"
                if game.start_time and game.court:
                    label += f"{game.start_time.strftime('%I:%M %p')} @ {game.court}"
                dot_buffer.write(f"    {game.game_id} [label=\"{label}\"];\n")
            dot_buffer.write("  }\n")

        for rnd in self.rounds:
            for game in rnd.games:
                for dep_game_id, _ in game.depends_on:
                    dot_buffer.write(f"  {dep_game_id} -> {game.game_id};\n")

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


def run_tournament_visualization(tournament_input: TournamentInput, rounds: List[Round], filename: str = "tournament_bracket"):
    scheduler = Scheduler(tournament_input, rounds)
    scheduler.schedule_games()
    exporter = GraphvizExporter(rounds, filename=filename)
    exporter.export_to_png()

def build_double_elim_to_single_elim(input_data: TournamentInput) -> List[Round]:
    team_count = len(input_data.seeded_teams)

    bracket_builders = {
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
        raise ValueError(f"Unsupported team count: {team_count}. Only 8-16 teams supported.")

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

    # Losers Semifinals (NEW!)
    r_ls = Round("Losers Semifinal")
    g19 = Game(game_id, None, None, [(g17.game_id, "W"), (g18.game_id, "W")])
    game_id += 1
    r_ls.games.append(g19)

    # Semifinals (Single Elimination starts here)
    r_semi = Round("Semifinals")
    g20 = Game(game_id, None, None, [(g9.game_id, "W"), (g19.game_id, "W")])
    game_id += 1
    g21 = Game(game_id, None, None, [(g10.game_id, "W"), (g19.game_id, "L")])
    game_id += 1
    r_semi.games.extend([g20, g21])

    # Championship
    r_final = Round("Championship")
    g22 = Game(game_id, None, None, [(g20.game_id, "W"), (g21.game_id, "W")])
    r_final.games.append(g22)

    rounds.extend([
        r_playin, r_w1, r_w2,
        r_l1, r_l2, r_lq, r_ls,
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
    # Losers Semifinal (1 game) – 2 → 1
    # ---------------------------
    r_ls = Round("Losers Semifinal")
    g21 = Game(game_id, None, None, [(g19.game_id, "W"), (g20.game_id, "W")])
    game_id += 1
    r_ls.add_game(g21)

    # ---------------------------
    # Semifinals (Single Elimination starts here)
    # We mirror the 12-team pattern: use W and L of the single LB semifinal to create two semis
    # ---------------------------
    r_semi = Round("Semifinals")
    g22 = Game(game_id, None, None, [(g10.game_id, "W"), (g21.game_id, "W")])
    game_id += 1
    g23 = Game(game_id, None, None, [(g11.game_id, "W"), (g21.game_id, "L")])
    game_id += 1
    r_semi.games.extend([g22, g23])

    # ---------------------------
    # Championship (Single Elimination)
    # ---------------------------
    r_final = Round("Championship")
    g24 = Game(game_id, None, None, [(g22.game_id, "W"), (g23.game_id, "W")])
    r_final.add_game(g24)

    rounds.extend([r_playin, r_w1, r_w2, r_lpr, r_l1, r_l2, r_lq, r_ls, r_semi, r_final])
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
    # Losers Semifinal (1 game) – 2 -> 1
    # ---------------------------
    r_ls = Round("Losers Semifinal")
    g23 = Game(game_id, None, None, [(g21.game_id, "W"), (g22.game_id, "W")])
    game_id += 1
    r_ls.add_game(g23)

    # ---------------------------
    # Semifinals (Single Elimination starts here)
    # Same crossover pattern you've used:
    #   Semi A: W(Winners SF A) vs W(Losers SF)
    #   Semi B: W(Winners SF B) vs L(Losers SF)
    # ---------------------------
    r_semi = Round("Semifinals")
    g24 = Game(game_id, None, None, [(g11.game_id, "W"), (g23.game_id, "W")])
    game_id += 1
    g25 = Game(game_id, None, None, [(g12.game_id, "W"), (g23.game_id, "L")])
    game_id += 1
    r_semi.games.extend([g24, g25])

    # ---------------------------
    # Championship (Single Elimination)
    # ---------------------------
    r_final = Round("Championship")
    g26 = Game(game_id, None, None, [(g24.game_id, "W"), (g25.game_id, "W")])
    r_final.add_game(g26)

    rounds.extend([r_w1, r_w2, r_w3, r_lpr, r_l1, r_l2, r_lq, r_ls, r_semi, r_final])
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
    # Losers Semifinal (1 game)
    # ---------------------------
    r_ls = Round("Losers Semifinal")
    g25 = Game(game_id, None, None, [(g23.game_id, "W"), (g24.game_id, "W")])
    game_id += 1
    r_ls.add_game(g25)

    # ---------------------------
    # Semifinals (Single Elimination starts here)
    # ---------------------------
    r_semi = Round("Semifinals")
    g26 = Game(game_id, None, None, [(g12.game_id, "W"), (g25.game_id, "W")])
    game_id += 1
    g27 = Game(game_id, None, None, [(g13.game_id, "W"), (g25.game_id, "L")])
    game_id += 1
    r_semi.games.extend([g26, g27])

    # ---------------------------
    # Championship (Single Elimination)
    # ---------------------------
    r_final = Round("Championship")
    g28 = Game(game_id, None, None, [(g26.game_id, "W"), (g27.game_id, "W")])
    r_final.add_game(g28)

    rounds.extend([r_w1, r_w2, r_w3, r_lpr, r_l1, r_l2, r_lq, r_ls, r_semi, r_final])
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
    # Losers Semifinal (1 game) – 2 -> 1
    # ---------------------------
    r_ls = Round("Losers Semifinal")
    g27 = Game(game_id, None, None, [(g25.game_id, "W"), (g26.game_id, "W")]); game_id += 1
    r_ls.add_game(g27)

    # ---------------------------
    # Semifinals (Single Elimination starts here)
    # Same crossover pattern you’re using:
    #   Semi A: W(WSF A) vs W(Losers SF)
    #   Semi B: W(WSF B) vs L(Losers SF)
    # ---------------------------
    r_semi = Round("Semifinals")
    g28 = Game(game_id, None, None, [(g13.game_id, "W"), (g27.game_id, "W")]); game_id += 1
    g29 = Game(game_id, None, None, [(g14.game_id, "W"), (g27.game_id, "L")]); game_id += 1
    r_semi.games.extend([g28, g29])

    # ---------------------------
    # Championship (Single Elimination)
    # ---------------------------
    r_final = Round("Championship")
    g30 = Game(game_id, None, None, [(g28.game_id, "W"), (g29.game_id, "W")])
    r_final.add_game(g30)

    rounds.extend([r_w1, r_w2, r_w3, r_l1, r_l2, r_l3, r_lq, r_ls, r_semi, r_final])
    validate_bracket(rounds)
    return rounds


if __name__ == "__main__":
    input_data = TournamentInput(
        seeded_teams=[
            "Joey", "Yasmine", "Suvi", "Astral", "Mike", "Spike Me Harder!", "Eva", "Edwin",
            "Big Dig Energy", "Loke", "Ashley", "Sandy Balls"
        ],
        num_days=2,
        day_times={
            1: ("09:00 AM", "05:00 PM")
            # 2: ("09:00 AM", "06:00 PM")
        },
        num_courts=2,
        match_duration_minutes=40
    )

    rounds = build_double_elim_to_single_elim(input_data)
    run_tournament_visualization(input_data, rounds)
    print("Bracket successfully generated.")
