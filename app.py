"""EcoTrack application entrypoint."""

from __future__ import annotations

from backend.config import get_settings
from backend.server import build_server


def main() -> None:
    settings = get_settings()
    server, _app = build_server(settings, seed_demo=True)
    url = f"http://{settings.host}:{settings.port}"
    print(f"EcoTrack server running at {url}")
    print("Demo accounts (clearly labelled in UI):")
    print("  Citizen 1 : citizen1@ecotrack.local / CitizenPass123!")
    print("  Citizen 2 : citizen2@ecotrack.local / CitizenPass123!")
    print("  Admin     : admin@ecotrack.local    / AdminPass123!")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down EcoTrack server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
