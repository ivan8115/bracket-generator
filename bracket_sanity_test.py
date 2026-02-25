from pathlib import Path

from bracket_generator import (
    TournamentInput,
    build_double_elim_to_single_elim,
    run_tournament_visualization,
    validate_bracket,
)


def make_input(team_count: int) -> TournamentInput:
    teams = [f"Team {i+1}" for i in range(team_count)]
    return TournamentInput(
        seeded_teams=teams,
        num_days=1,
        day_times={1: ("08:00 AM", "10:00 PM")},
        num_courts=4,
        match_duration_minutes=30,
    )


def sanity_check(team_count: int) -> None:
    input_data = make_input(team_count)
    rounds = build_double_elim_to_single_elim(input_data)
    validate_bracket(rounds)

    filename = f"tournament_bracket_{team_count}"
    run_tournament_visualization(input_data, rounds, filename=filename)

    png_path = Path(f"{filename}.png")
    if not png_path.exists():
        raise RuntimeError(f"Expected PNG was not generated: {png_path}")


def main() -> None:
    for team_count in range(8, 17):
        print(f"\n=== Sanity check: {team_count} teams ===")
        sanity_check(team_count)
    print("\nAll sanity checks passed and PNGs generated for 8-16 teams.")


if __name__ == "__main__":
    main()
