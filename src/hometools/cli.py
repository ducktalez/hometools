"""Command-line entry points for hometools."""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence
from pathlib import Path

from hometools.config import (
    get_audio_library_dir,
    get_audio_nas_dir,
    get_audio_port,
    get_channel_port,
    get_stream_host,
    get_stream_safe_mode,
    get_video_library_dir,
    get_video_nas_dir,
    get_video_port,
)
from hometools.logging_config import setup_logging


def _add_serve_parser(subparsers, name: str, help_text: str, func):
    """Add a serve-* subcommand with common --library-dir/--host/--port arguments."""
    p = subparsers.add_parser(name, help=help_text)
    p.add_argument("--library-dir", type=Path, default=None, help="Local library directory.")
    p.add_argument("--host", default=None, help="Bind host.")
    p.add_argument("--port", type=int, default=None, help="Bind port.")
    p.add_argument("--safe-mode", action="store_true", help="Disable streaming caches and PWA extras for a minimal fallback mode.")
    p.set_defaults(func=func)
    return p


def _add_sync_parser(subparsers, name: str, help_text: str, func):
    """Add a sync-* subcommand with common --source/--target/--dry-run arguments."""
    p = subparsers.add_parser(name, help=help_text)
    p.add_argument("--source", type=Path, default=None, help="Mounted NAS source directory.")
    p.add_argument("--target", type=Path, default=None, help="Local library directory.")
    p.add_argument("--dry-run", action="store_true", help="Show what would be copied.")
    p.set_defaults(func=func)
    return p


def build_parser() -> argparse.ArgumentParser:
    """Build the top-level CLI parser."""
    parser = argparse.ArgumentParser(prog="hometools")
    subparsers = parser.add_subparsers(dest="command", required=True)

    # Audio
    _add_serve_parser(subparsers, "serve-audio", "Start the local audio streaming web UI.", run_serve_audio)
    _add_sync_parser(subparsers, "sync-audio", "Copy new/changed audio files from NAS to library.", run_sync_audio)

    # Video
    _add_serve_parser(subparsers, "serve-video", "Start the local video streaming web UI.", run_serve_video)
    _add_sync_parser(subparsers, "sync-video", "Copy new/changed video files from NAS to library.", run_sync_video)

    # Combined streaming
    serve_all = subparsers.add_parser("serve-all", help="Start audio + video + channel servers on separate ports.")
    serve_all.add_argument("--host", default=None, help="Bind host.")
    serve_all.add_argument("--audio-port", type=int, default=None, help="Audio server port.")
    serve_all.add_argument("--video-port", type=int, default=None, help="Video server port.")
    serve_all.add_argument("--channel-port", type=int, default=None, help="Channel server port.")
    serve_all.add_argument("--channel-config", type=Path, default=None, help="Channel program YAML (channel.yaml).")
    serve_all.add_argument("--safe-mode", action="store_true", help="Run all servers in minimal no-cache safe mode.")
    serve_all.set_defaults(func=run_serve_all)

    # Channel (TV) server
    serve_channel = subparsers.add_parser("serve-channel", help="Start the channel (TV) live streaming server.")
    serve_channel.add_argument("--library-dir", type=Path, default=None, help="Video library directory.")
    serve_channel.add_argument("--audio-dir", type=Path, default=None, help="Audio library directory.")
    serve_channel.add_argument("--host", default=None, help="Bind host.")
    serve_channel.add_argument("--port", type=int, default=None, help="Bind port.")
    serve_channel.add_argument("--config", type=Path, default=None, help="Channel program YAML (channel.yaml).")
    serve_channel.set_defaults(func=run_serve_channel)

    # Media organizer
    serve_org = subparsers.add_parser("serve-organizer", help="Start the media organizer (video overview) server.")
    serve_org.add_argument(
        "--dir", dest="dirs", type=Path, action="append", default=None, help="Media folder (repeatable). Default: HOMETOOLS_ORGANIZER_DIRS."
    )
    serve_org.add_argument("--host", default=None, help="Bind host.")
    serve_org.add_argument("--port", type=int, default=None, help="Bind port.")
    serve_org.set_defaults(func=run_serve_organizer)

    stream_cfg = subparsers.add_parser("streaming-config", help="Show current streaming configuration.")
    stream_cfg.set_defaults(func=run_streaming_config)

    stream_reset = subparsers.add_parser("stream-reset", help="Remove generated streaming artefacts for one server.")
    stream_reset.add_argument("--server", choices=["audio", "video", "all"], required=True)
    stream_reset.add_argument("--hard", action="store_true", help="Also delete thumbnails, metadata caches and failure entries.")
    stream_reset.set_defaults(func=run_stream_reset)

    stream_prewarm = subparsers.add_parser(
        "stream-prewarm",
        help="Build streaming index snapshots and thumbnails without starting the server.",
    )
    stream_prewarm.add_argument("--server", choices=["audio", "video"], required=True)
    stream_prewarm.add_argument("--mode", choices=["missing", "full"], default="missing")
    stream_prewarm.add_argument("--scope", choices=["all", "index", "thumbnails"], default="all")
    stream_prewarm.set_defaults(func=run_stream_prewarm)

    stream_issues = subparsers.add_parser("stream-issues", help="Show currently open irregularities collected from warnings/errors.")
    stream_issues.add_argument("--json", action="store_true", help="Emit machine-readable JSON for schedulers.")
    stream_issues.add_argument(
        "--min-severity",
        choices=["warning", "error", "critical"],
        default="warning",
        help="Only include issues at or above this severity.",
    )
    stream_issues.add_argument("--only-errors", action="store_true", help="Shortcut for --min-severity error.")
    stream_issues.add_argument(
        "--fail-on-match",
        action="store_true",
        help="Return exit code 1 when filtered issues are present (useful for schedulers).",
    )
    stream_issues.set_defaults(func=run_stream_issues)

    stream_todos = subparsers.add_parser("stream-todos", help="Derive task candidates from the current open streaming irregularities.")
    stream_todos.add_argument("--json", action="store_true", help="Emit machine-readable JSON.")
    stream_todos.add_argument(
        "--min-severity",
        choices=["warning", "error", "critical"],
        default="warning",
        help="Only derive tasks from issues at or above this severity.",
    )
    stream_todos.add_argument("--only-errors", action="store_true", help="Shortcut for --min-severity error.")
    stream_todos.add_argument("--max-items", type=int, default=None, help="Limit the number of generated task candidates.")
    stream_todos.add_argument(
        "--fail-on-match",
        action="store_true",
        help="Return exit code 1 when filtered task candidates are present.",
    )
    stream_todos.set_defaults(func=run_stream_todos)

    stream_scheduler = subparsers.add_parser("stream-scheduler", help="Run the first scheduler stub once (issues -> task candidates).")
    stream_scheduler.add_argument("--json", action="store_true", help="Emit machine-readable JSON.")
    stream_scheduler.add_argument(
        "--min-severity",
        choices=["warning", "error", "critical"],
        default="warning",
        help="Only process issues at or above this severity.",
    )
    stream_scheduler.add_argument("--only-errors", action="store_true", help="Shortcut for --min-severity error.")
    stream_scheduler.add_argument("--max-items", type=int, default=None, help="Limit the number of generated task candidates.")
    stream_scheduler.add_argument(
        "--cooldown-seconds",
        type=int,
        default=3600,
        help="Suppress already emitted tasks for this many seconds unless severity increases.",
    )
    stream_scheduler.add_argument(
        "--fail-on-match",
        action="store_true",
        help="Return exit code 1 when generated task candidates are present.",
    )
    stream_scheduler.set_defaults(func=run_stream_scheduler)

    stream_dashboard = subparsers.add_parser(
        "stream-dashboard", help="Show a combined dashboard of open issues, task candidates and scheduler state."
    )
    stream_dashboard.add_argument("--json", action="store_true", help="Emit machine-readable JSON.")
    stream_dashboard.add_argument(
        "--min-severity",
        choices=["warning", "error", "critical"],
        default="warning",
        help="Only include items at or above this severity.",
    )
    stream_dashboard.add_argument("--only-errors", action="store_true", help="Shortcut for --min-severity error.")
    stream_dashboard.add_argument("--max-items", type=int, default=5, help="Max task items to display.")
    stream_dashboard.add_argument(
        "--fail-on-match",
        action="store_true",
        help="Return exit code 1 when active task candidates are present.",
    )
    stream_dashboard.set_defaults(func=run_stream_dashboard)

    stream_todo_state = subparsers.add_parser(
        "stream-todo-state", help="Acknowledge, snooze or clear the state of a grouped streaming task."
    )
    stream_todo_state.add_argument("--todo-key", required=True, help="Grouped task key from stream-todos / stream-scheduler output.")
    stream_todo_state.add_argument("--action", choices=["acknowledge", "snooze", "clear"], required=True)
    stream_todo_state.add_argument("--reason", default="", help="Optional note stored with the state change.")
    stream_todo_state.add_argument("--seconds", type=int, default=3600, help="Snooze duration in seconds (only used with --action snooze).")
    stream_todo_state.add_argument(
        "--min-severity",
        choices=["warning", "error", "critical"],
        default="warning",
        help="Severity threshold used to resolve the current task candidate.",
    )
    stream_todo_state.add_argument("--json", action="store_true", help="Emit machine-readable JSON.")
    stream_todo_state.set_defaults(func=run_stream_todo_state)

    setup_pc = subparsers.add_parser("setup-pycharm", help="Generate PyCharm run configurations for streaming.")
    setup_pc.add_argument("--project-root", type=Path, default=Path.cwd())
    setup_pc.set_defaults(func=run_setup_pycharm)

    build_webui_p = subparsers.add_parser(
        "build-webui",
        help="Build the Vite/TypeScript web UI bundle (skipped when already up to date).",
    )
    build_webui_p.add_argument("--force", action="store_true", help="Rebuild even if the bundle is up to date.")
    build_webui_p.set_defaults(func=run_build_webui)

    # Video organizer
    rename_series = subparsers.add_parser(
        "rename-series",
        help="Propose TMDB-based renames for series episodes in a folder.",
    )
    rename_series.add_argument("path", type=Path, help="Series folder (or parent of multiple series folders).")
    rename_series.add_argument("--language", default="de", help="TMDB language code (default: de).")
    rename_series.add_argument("--dry-run", action="store_true", help="Show proposals without prompting for confirmation.")
    rename_series.add_argument("--recursive", action="store_true", help="Recurse into subdirectories (treat path as series root).")
    rename_series.set_defaults(func=run_rename_series)

    gen_overrides = subparsers.add_parser(
        "generate-overrides",
        help="Generate a hometools_overrides.yaml template from TMDB data.",
    )
    gen_overrides.add_argument("path", type=Path, help="Series folder to scan.")
    gen_overrides.add_argument("--language", default="de", help="TMDB language code (default: de).")
    gen_overrides.add_argument(
        "--output",
        type=Path,
        default=None,
        help="Output file path (default: hometools_overrides.yaml in the series folder).",
    )
    gen_overrides.set_defaults(func=run_generate_overrides)

    validate_overrides_p = subparsers.add_parser(
        "validate-overrides",
        help="Lint hometools_overrides.yaml files in a media library (typos, unknown languages, stale episode keys).",
    )
    validate_overrides_p.add_argument(
        "--library-dir",
        type=Path,
        default=None,
        help="Library directory to scan (default: video library dir).",
    )
    validate_overrides_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON.")
    validate_overrides_p.add_argument(
        "--fail-on-warning",
        action="store_true",
        help="Return exit code 1 also on warnings (default: only errors fail).",
    )
    validate_overrides_p.set_defaults(func=run_validate_overrides)

    scan_lib_p = subparsers.add_parser(
        "scan-library",
        help="Analyse media library structure and report organisation hints (oversized folders, episode naming, language tags).",
    )
    scan_lib_p.add_argument(
        "--library-dir",
        type=Path,
        default=None,
        help="Library directory to analyse (default: video library dir).",
    )
    scan_lib_p.add_argument(
        "--media",
        choices=["video", "audio"],
        default="video",
        help="Media type to scan (default: video).",
    )
    scan_lib_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON.")
    scan_lib_p.add_argument(
        "--fail-on-warning",
        action="store_true",
        help="Return exit code 1 when warnings are found.",
    )
    scan_lib_p.set_defaults(func=run_scan_library)

    missing_eps_p = subparsers.add_parser(
        "missing-episodes",
        help="List missing individual episodes inside existing series seasons (no whole seasons).",
    )
    missing_eps_p.add_argument(
        "--library-dir",
        type=Path,
        default=None,
        help="Video library directory to analyse (default: video library dir).",
    )
    missing_eps_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON.")
    missing_eps_p.set_defaults(func=run_missing_episodes)

    export_openapi_p = subparsers.add_parser(
        "export-openapi",
        help="Export the FastAPI OpenAPI schema for a server (contract source for native clients).",
    )
    export_openapi_p.add_argument(
        "--server",
        choices=["video", "audio"],
        default="video",
        help="Which server's schema to export (default: video).",
    )
    export_openapi_p.add_argument(
        "--output",
        type=Path,
        default=None,
        help="Output file (default: clients/shared/openapi/<server>-openapi.json).",
    )
    export_openapi_p.set_defaults(func=run_export_openapi)

    return parser


# ---------------------------------------------------------------------------
# Server banner & library pre-check
# ---------------------------------------------------------------------------


def _get_local_ips() -> list[str]:
    """Return a list of local IPv4 addresses this machine has.

    Filters out loopback (127.x), auto-config (169.254.x), and virtual
    network adapters (172.x for Docker/Hyper-V).
    """
    import socket

    ips = []
    try:
        # Create a socket connection to a non-routable address to find the primary local IP
        # This doesn't actually send any data
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))
        primary_ip = sock.getsockname()[0]
        sock.close()
        ips.append(primary_ip)
    except Exception:
        pass

    # Also try to get all IPv4 addresses from network interfaces
    try:
        import socket as socket_module

        hostname = socket_module.gethostname()
        all_ips = socket_module.gethostbyname_ex(hostname)[2]
        for ip in all_ips:
            # Filter: skip loopback, auto-config, and virtual networks
            if (
                ip.startswith("127.")
                or ip.startswith("169.254")
                or ip.startswith("172.")  # Docker/Hyper-V virtual
                or (ip.startswith("10.") and ip not in ips)
            ):  # Private IP, but check duplicates
                continue
            if ip not in ips:
                ips.append(ip)
    except Exception:
        pass

    return ips or ["127.0.0.1"]


def _console_print(text: str = "") -> None:
    """Print text safely even on Windows consoles without full Unicode support."""
    encoding = getattr(sys.stdout, "encoding", None) or "utf-8"
    try:
        print(text)
    except UnicodeEncodeError:
        sanitized = text.encode(encoding, errors="replace").decode(encoding, errors="replace")
        print(sanitized)


def _print_server_banner(current: str, host: str, port: int) -> None:
    """Print the URL(s) for the server that is being started.

    *current* is ``"audio"``, ``"video"`` or ``"channel"``.
    When host is ``0.0.0.0`` (all interfaces), the first available network IP
    is shown as the primary address with ``127.0.0.1`` in parentheses.
    """
    icons = {"audio": "🎵", "video": "🎬", "channel": "📺", "organizer": "🗂"}
    icon = icons.get(current, "🌐")

    if host == "0.0.0.0":
        local_ips = _get_local_ips()
        # First non-loopback IP is the "network" address we want to highlight
        network_ip = local_ips[0] if local_ips else "127.0.0.1"
        primary_url = f"http://{network_ip}:{port}/"
        local_url = f"http://127.0.0.1:{port}/"
        if network_ip != "127.0.0.1":
            url_display = f"{primary_url}  ({local_url})"
        else:
            url_display = primary_url
    else:
        url_display = f"http://{host}:{port}/"

    _console_print(f"\n  {icon}  {url_display}\n")


def _check_library_dir(path: Path, label: str) -> None:
    """Print a warning if the library directory is not accessible (with timeout)."""
    from hometools.streaming.core.server_utils import check_library_accessible

    ok, msg = check_library_accessible(path)
    if ok:
        return

    _console_print(f"\n⚠  {label}-Bibliothek: {msg}")
    _console_print("   Server startet trotzdem — die Bibliothek kann später verfügbar werden.\n")


# ---------------------------------------------------------------------------
# Audio handlers
# ---------------------------------------------------------------------------


def run_serve_audio(args: argparse.Namespace) -> int:
    """Start the local audio streaming server."""
    import uvicorn

    from hometools.streaming.audio.server import create_app

    setup_logging(log_file="auto", log_name="audio")
    host = args.host or get_stream_host()
    port = args.port or get_audio_port()
    library = args.library_dir or get_audio_library_dir()
    safe_mode = args.safe_mode or get_stream_safe_mode()
    _check_library_dir(library, "Audio")
    _print_server_banner("audio", host, port)
    app = create_app(library, safe_mode=safe_mode)
    uvicorn.run(app, host=host, port=port)
    return 0


def run_sync_audio(args: argparse.Namespace) -> int:
    """Run a manual sync from the NAS audio source to the local library."""
    from hometools.streaming.audio.sync import sync_audio_library

    setup_logging(log_file=None)
    return _run_sync(args, get_audio_nas_dir(), get_audio_library_dir(), sync_audio_library, "audio")


# ---------------------------------------------------------------------------
# Video handlers
# ---------------------------------------------------------------------------


def run_serve_video(args: argparse.Namespace) -> int:
    """Start the local video streaming server."""
    import uvicorn

    from hometools.streaming.video.server import create_app

    setup_logging(log_file="auto", log_name="video")
    host = args.host or get_stream_host()
    port = args.port or get_video_port()
    library = args.library_dir or get_video_library_dir()
    safe_mode = args.safe_mode or get_stream_safe_mode()
    _check_library_dir(library, "Video")
    _print_server_banner("video", host, port)
    app = create_app(library, safe_mode=safe_mode)
    uvicorn.run(app, host=host, port=port)
    return 0


def run_sync_video(args: argparse.Namespace) -> int:
    """Run a manual sync from the NAS video source to the local library."""
    from hometools.streaming.video.sync import sync_video_library

    setup_logging(log_file=None)
    return _run_sync(args, get_video_nas_dir(), get_video_library_dir(), sync_video_library, "video")


# ---------------------------------------------------------------------------
# Combined streaming handlers
# ---------------------------------------------------------------------------


def run_serve_all(args: argparse.Namespace) -> int:
    """Start all three streaming servers on separate ports."""
    from hometools.streaming.setup import serve_all

    setup_logging(log_file="auto", log_name="serve-all")
    serve_all(
        host=args.host or get_stream_host(),
        audio_port=args.audio_port or get_audio_port(),
        video_port=args.video_port or get_video_port(),
        channel_port=getattr(args, "channel_port", None) or get_channel_port(),
        safe_mode=args.safe_mode or get_stream_safe_mode(),
        channel_config=getattr(args, "channel_config", None),
    )
    return 0


def run_serve_channel(args: argparse.Namespace) -> int:
    """Start the channel (TV) live HLS server."""
    import uvicorn

    from hometools.config import get_channel_config_file
    from hometools.streaming.channel.server import create_app

    setup_logging(log_file="auto", log_name="channel")
    host = args.host or get_stream_host()
    port = args.port or get_channel_port()
    video_dir = args.library_dir or get_video_library_dir()
    audio_dir = args.audio_dir or get_audio_library_dir()
    config_file = args.config or get_channel_config_file()

    _console_print(f"\n  Channel server → http://{host}:{port}/   (VLC: http://{host}:{port}/live.m3u8)")
    _console_print(f"      Config: {config_file}{'' if config_file.is_file() else ' (missing — whole libraries)'}")
    _console_print(f"      Video:  {video_dir}")
    _console_print(f"      Audio:  {audio_dir}\n")

    app = create_app(config_file=config_file, video_dir=video_dir, audio_dir=audio_dir)
    uvicorn.run(app, host=host, port=port)
    return 0


def run_serve_organizer(args: argparse.Namespace) -> int:
    """Start the media organizer server."""
    import uvicorn

    from hometools.config import get_organizer_dirs, get_organizer_port
    from hometools.streaming.organizer.server import create_app

    setup_logging(log_file="auto", log_name="organizer")
    host = args.host or get_stream_host()
    port = args.port or get_organizer_port()
    dirs = args.dirs if args.dirs else get_organizer_dirs()
    for d in dirs:
        if not d.is_dir():
            _console_print(f"\n⚠  Organizer-Ordner nicht gefunden: {d}")
    _print_server_banner("organizer", host, port)
    app = create_app(dirs=dirs)
    uvicorn.run(app, host=host, port=port)
    return 0


def run_stream_reset(args: argparse.Namespace) -> int:
    """Delete generated streaming artefacts for one or both servers."""
    from hometools.streaming.core.maintenance import reset_stream_generated

    setup_logging(log_file=None)
    results = reset_stream_generated(args.server, hard=args.hard)
    for result in results:
        print(f"[{result.server}] removed {len(result.removed_paths)} path(s), failure entries cleared: {result.failure_entries_removed}")
        for path in result.removed_paths:
            print(f"  - {path}")
    return 0


def run_stream_prewarm(args: argparse.Namespace) -> int:
    """Build cache artefacts for one server without starting uvicorn."""
    from hometools.streaming.core.maintenance import prewarm_stream

    setup_logging(log_file=None)
    result = prewarm_stream(args.server, mode=args.mode, scope=args.scope)
    print(
        f"[{result.server}] prewarm complete — mode={result.mode}, scope={result.scope}, "
        f"index_items={result.index_count}, thumbnails_generated={result.thumbnails_generated}, thumbnails_skipped={result.thumbnails_skipped}"
    )
    return 0


def run_stream_issues(args: argparse.Namespace) -> int:
    """Print open irregularities collected from warnings/errors."""
    from hometools.config import get_cache_dir
    from hometools.streaming.core.issue_registry import summarize_open_issues

    setup_logging(log_file=None)
    min_severity = _resolve_min_severity(args)
    summary = summarize_open_issues(get_cache_dir(), min_severity=min_severity)
    if args.json:
        print(json.dumps(summary, ensure_ascii=False, indent=2))
    else:
        print(
            f"Open issues >= {summary['min_severity']}: {summary['count']} "
            f"(warnings={summary['warnings']}, errors={summary['errors']}, criticals={summary['criticals']})"
        )
        for item in summary["items"]:
            print(f"- [{item['severity']}] {item['source']}: {item['message']} (count={item['count']})")
    return 1 if args.fail_on_match and summary["count"] else 0


def run_stream_todos(args: argparse.Namespace) -> int:
    """Derive and print task candidates from open irregularities."""
    from hometools.config import get_cache_dir
    from hometools.streaming.core.issue_registry import generate_todo_candidates

    setup_logging(log_file=None)
    payload = generate_todo_candidates(
        get_cache_dir(),
        min_severity=_resolve_min_severity(args),
        max_items=args.max_items,
        persist=True,
    )
    if args.json:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print(f"Task candidates >= {payload['min_severity']}: {payload['count']} (from {payload['source_issue_count']} open issue(s))")
        for item in payload["items"]:
            print(f"- [{item['priority']}/{item['severity']}] {item['source']}: {item['message']} (count={item['count']})")
    return 1 if args.fail_on_match and payload["count"] else 0


def run_stream_scheduler(args: argparse.Namespace) -> int:
    """Run the first scheduler stub once and persist task candidates."""
    from hometools.config import get_cache_dir
    from hometools.streaming.core.issue_registry import run_scheduler_once

    setup_logging(log_file=None)
    result = run_scheduler_once(
        get_cache_dir(),
        min_severity=_resolve_min_severity(args),
        max_items=args.max_items,
        cooldown_seconds=max(int(getattr(args, "cooldown_seconds", 3600)), 0),
    )
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(
            f"Scheduler run complete: status={result['status']}, open_issues={result['open_issue_count']}, "
            f"todo_candidates={result['todo_count']}, active={result['active_todo_count']}, suppressed={result['suppressed_todo_count']}"
        )
        print(f"Task file: {result['todo_candidates_path']}")
        top_todo = result.get("top_todo")
        if isinstance(top_todo, dict):
            print(f"Top task: [{top_todo.get('priority', '?')}] {top_todo.get('message', '')}")
    return 1 if args.fail_on_match and result["active_todo_count"] else 0


def run_stream_todo_state(args: argparse.Namespace) -> int:
    """Update acknowledge/snooze state for a grouped task."""
    from hometools.config import get_cache_dir
    from hometools.streaming.core.issue_registry import acknowledge_todo, clear_todo_state, snooze_todo

    setup_logging(log_file=None)
    if args.action == "snooze" and int(args.seconds) <= 0:
        print("--seconds must be > 0 for snooze")
        return 2

    if args.action == "acknowledge":
        result = acknowledge_todo(get_cache_dir(), args.todo_key, reason=args.reason, min_severity=_resolve_min_severity(args))
    elif args.action == "snooze":
        result = snooze_todo(
            get_cache_dir(),
            args.todo_key,
            seconds=args.seconds,
            reason=args.reason,
            min_severity=_resolve_min_severity(args),
        )
    else:
        result = clear_todo_state(get_cache_dir(), args.todo_key)

    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(f"Task state update: ok={result.get('ok', False)}, key={result.get('todo_key', '')}, state={result.get('state', '')}")
        if result.get("message"):
            print(result["message"])
        if result.get("snoozed_until"):
            print(f"Snoozed until: {result['snoozed_until']}")
    return 0 if result.get("ok", False) else 1


def run_stream_dashboard(args: argparse.Namespace) -> int:
    """Show a combined dashboard of open issues, tasks and scheduler state."""
    from hometools.config import get_cache_dir
    from hometools.streaming.core.issue_dashboard import build_dashboard_data, format_dashboard_table

    setup_logging(log_file=None)
    data = build_dashboard_data(
        get_cache_dir(),
        min_severity=_resolve_min_severity(args),
        max_todo_items=max(int(getattr(args, "max_items", 5)), 1),
    )
    if args.json:
        print(json.dumps(data, ensure_ascii=False, indent=2))
    else:
        print(format_dashboard_table(data))
    active = int((data.get("todos") or {}).get("active_count", 0))
    return 1 if args.fail_on_match and active else 0


def run_streaming_config(args: argparse.Namespace) -> int:
    """Print the current streaming configuration."""
    from hometools.streaming.setup import print_streaming_config

    print_streaming_config()
    return 0


def run_setup_pycharm(args: argparse.Namespace) -> int:
    """Generate PyCharm run configurations."""
    from hometools.streaming.setup import generate_pycharm_configs

    created = generate_pycharm_configs(args.project_root.resolve())
    for p in created:
        _console_print(f"  ✓ {p.name}")
    _console_print(f"\n{len(created)} PyCharm run configuration(s) created. Restart PyCharm to see them.")
    return 0


def run_build_webui(args: argparse.Namespace) -> int:
    """Build the Vite/TypeScript web UI bundle."""
    from hometools.streaming.webui_build import build_webui

    setup_logging()
    ok = build_webui(force=args.force)
    if ok:
        _console_print("  ✓ webui bundle ready")
        return 0
    _console_print("  ✗ webui build failed — see log above. Server will run with a stale/missing bundle.")
    return 1


# ---------------------------------------------------------------------------
# Video organizer handlers
# ---------------------------------------------------------------------------


def _init_tmdb(language: str = "de"):
    """Initialise the TMDB client and return ``(tv, season_api)``."""
    from tmdbv3api import TV, Season, TMDb

    from hometools.config import get_tmdb_api_key

    tmdb = TMDb()
    tmdb.api_key = get_tmdb_api_key()
    tmdb.language = language
    return TV(), Season()


def run_rename_series(args: argparse.Namespace) -> int:
    """Propose TMDB-based renames for series episodes."""
    from hometools.streaming.core.media_overrides import load_overrides
    from hometools.utils import user_rename_from_to_dict
    from hometools.video.organizer import series_rename_episodes

    setup_logging(log_file=None)
    path: Path = args.path.resolve()
    if not path.is_dir():
        _console_print(f"Fehler: {path} ist kein Verzeichnis.")
        return 2

    tv, season_api = _init_tmdb(args.language)

    dirs = []
    if args.recursive:
        for d in sorted(path.glob("**/*/")):
            if any(x in str(d) for x in ["#recycle", "#REST"]):
                continue
            if d.is_dir():
                dirs.append(d)
    else:
        dirs = [path]

    total_proposals = 0
    for dir_p in dirs:
        overrides = load_overrides(dir_p)
        try:
            from_to = series_rename_episodes(dir_p, season_api, tv, overrides=overrides)
        except Exception as ex:
            _console_print(f"Fehler bei {dir_p.name}: {ex}")
            continue

        if not from_to:
            continue

        _console_print(f"\n{'─' * 60}")
        _console_print(f"  📂 {dir_p.name}  ({len(from_to)} Vorschläge)")
        _console_print(f"{'─' * 60}")
        for old, new in from_to.items():
            _console_print(f"  \033[31m{old.name}\033[0m")
            _console_print(f"  \033[32m→ {new.name}\033[0m")
            _console_print()

        total_proposals += len(from_to)

        if not args.dry_run:
            user_rename_from_to_dict(from_to, confirm_each=False)

    if total_proposals == 0:
        _console_print("Keine Umbenennung nötig — alle Dateien sind bereits korrekt benannt.")
    elif args.dry_run:
        _console_print(f"\nDry-Run: {total_proposals} Umbenennung(en) vorgeschlagen. Ohne --dry-run ausführen zum Anwenden.")
    return 0


def run_generate_overrides(args: argparse.Namespace) -> int:
    """Generate a hometools_overrides.yaml template from TMDB data."""
    import yaml

    from hometools.streaming.core.media_overrides import OVERRIDE_FILENAME
    from hometools.video.organizer import generate_overrides_yaml

    setup_logging(log_file=None)
    path: Path = args.path.resolve()
    if not path.is_dir():
        _console_print(f"Fehler: {path} ist kein Verzeichnis.")
        return 2

    tv, season_api = _init_tmdb(args.language)

    data = generate_overrides_yaml(path, season_api, tv)
    if data is None:
        _console_print(f"Keine TMDB-Daten für: {path.name}")
        return 1

    output_path = args.output or (path / OVERRIDE_FILENAME)

    yaml_str = yaml.dump(data, allow_unicode=True, default_flow_style=False, sort_keys=False)

    if output_path.exists():
        _console_print(f"⚠  Datei existiert bereits: {output_path}")
        x = input("  Überschreiben? (Enter=ja, beliebig=nein) ")
        if x != "":
            _console_print("Abgebrochen.")
            return 0

    output_path.write_text(yaml_str, encoding="utf-8")
    _console_print(f"✓ Override-Vorlage geschrieben: {output_path}")
    _console_print(f"  {len(data.get('episodes', {}))} Episode(n), Serientitel: {data.get('series_title', '?')}")
    _console_print("  Bitte prüfen und bei Bedarf anpassen.")
    return 0


def run_validate_overrides(args: argparse.Namespace) -> int:
    """Lint all hometools_overrides.yaml files in a media library."""
    from hometools.streaming.core.overrides_validator import (
        SEVERITY_ERROR,
        SEVERITY_INFO,
        SEVERITY_WARNING,
        validate_overrides,
    )

    # In --json mode keep stdout machine-parseable: don't add console log handlers.
    if not args.json:
        setup_logging(log_file=None)
    else:
        import logging as _logging

        _logging.getLogger().setLevel(_logging.CRITICAL)
    library_dir: Path = (args.library_dir or get_video_library_dir()).resolve()
    if not library_dir.is_dir():
        _console_print(f"Fehler: {library_dir} ist kein Verzeichnis.")
        return 2

    report = validate_overrides(library_dir)

    if args.json:
        print(json.dumps(report.to_dict(), indent=2, ensure_ascii=False))
    else:
        _console_print(f"Library: {library_dir}")
        _console_print(
            f"Gescannt: {report.scanned_folders} Ordner, "
            f"{report.parsed_files} Override-Datei(en) geladen, "
            f"{len(report.issues)} Befund(e) "
            f"({len(report.errors)} Fehler, {len(report.warnings)} Warnungen).\n"
        )
        if not report.issues:
            _console_print("Keine Befunde — alle Override-Dateien sehen sauber aus.")
        else:
            icons = {
                SEVERITY_ERROR: "✗",
                SEVERITY_WARNING: "!",
                SEVERITY_INFO: "i",
            }
            for issue in report.issues:
                icon = icons.get(issue.severity, "?")
                folder_display = issue.folder if issue.folder else "<root>"
                _console_print(f"  {icon} [{issue.code}] {folder_display}")
                _console_print(f"      {issue.message}")

    if report.has_errors:
        return 1
    if args.fail_on_warning and report.warnings:
        return 1
    return 0


def run_scan_library(args: argparse.Namespace) -> int:
    """Analyse media library structure and print organisation hints."""
    from hometools.streaming.core.library_scan import scan_audio_library, scan_video_library

    setup_logging(log_file=None)
    media_type: str = args.media
    default_dir = get_video_library_dir() if media_type == "video" else get_audio_library_dir()
    library_dir: Path = (args.library_dir or default_dir).resolve()

    if not library_dir.is_dir():
        _console_print(f"Fehler: {library_dir} ist kein Verzeichnis.")
        return 2

    if media_type == "video":
        report = scan_video_library(library_dir)
    else:
        report = scan_audio_library(library_dir)

    if args.json:
        print(json.dumps(report.to_dict(), indent=2, ensure_ascii=False))
    else:
        _console_print(f"Library ({media_type}): {library_dir}")
        _console_print(
            f"Gescannt: {report.scanned_folders} Ordner, {report.checked_files} Datei(en) — "
            f"{len(report.issues)} Befund(e) ({len(report.warnings)} Warnungen).\n"
        )
        if not report.issues:
            _console_print("Keine Hinweise — Bibliotheksstruktur sieht gut aus.")
        else:
            icons = {"warning": "!", "info": "i"}
            for issue in report.issues:
                icon = icons.get(issue.severity, "?")
                _console_print(f"  {icon} [{issue.check}] {issue.folder}")
                _console_print(f"      {issue.message}")
                if issue.hint:
                    _console_print(f"      → {issue.hint}")
                _console_print("")

    if args.fail_on_warning and report.has_warnings:
        return 1
    return 0


def run_missing_episodes(args: argparse.Namespace) -> int:
    """List missing individual episodes inside existing series seasons."""
    from hometools.streaming.core.episode_gaps import find_missing_episodes
    from hometools.streaming.video.catalog import build_video_index

    setup_logging(log_file=None)
    library_dir: Path = (args.library_dir or get_video_library_dir()).resolve()

    if not library_dir.is_dir():
        _console_print(f"Fehler: {library_dir} ist kein Verzeichnis.")
        return 2

    items = build_video_index(library_dir, cache_dir=None)
    gaps = find_missing_episodes(items)

    if args.json:
        print(json.dumps([g.to_dict() for g in gaps], indent=2, ensure_ascii=False))
        return 0

    total = sum(len(g.missing_episodes) for g in gaps)
    _console_print(f"Video-Bibliothek: {library_dir}")
    _console_print(f"{len(gaps)} Staffel(n) mit fehlenden Einzelfolgen, {total} Folge(n) insgesamt.\n")
    if not gaps:
        _console_print("Keine fehlenden Einzelfolgen gefunden.")
        return 0
    for g in gaps:
        missing = ", ".join(f"E{n:02d}" for n in g.missing_episodes)
        _console_print(f"  {g.series} — Staffel {g.season}")
        _console_print(f"      Fehlt: {missing}  (vorhanden E{g.first_episode}\u2013E{g.last_episode}, {len(g.present_episodes)} Folgen)")
        if g.folder:
            _console_print(f"      {g.folder}")
        _console_print("")
    return 0


def run_export_openapi(args: argparse.Namespace) -> int:
    """Export a server's OpenAPI schema as JSON (contract for native clients).

    The schema is the single source of truth shared by the web admin UI and
    the native clients (Android TV, future iOS/Android). Generating a typed
    client from this file (e.g. via openapi-generator) keeps the clients from
    drifting away from the backend API.
    """
    setup_logging(log_file=None)

    if args.server == "audio":
        from hometools.streaming.audio.server import create_app
    else:
        from hometools.streaming.video.server import create_app

    try:
        app = create_app()
        # Reuse the same JSON-API-only schema builder the live servers serve at
        # /openapi.json. Binary/HTML routes are excluded (they also break
        # FastAPI's schema builder under `from __future__ import annotations`).
        from hometools.streaming.core.openapi_schema import build_api_openapi

        schema = build_api_openapi(app)
    except Exception as exc:
        _console_print(f"Fehler beim Erzeugen des OpenAPI-Schemas: {exc}")
        return 1

    output: Path = args.output or (Path("clients") / "shared" / "openapi" / f"{args.server}-openapi.json")
    try:
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps(schema, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    except OSError as exc:
        _console_print(f"Fehler beim Schreiben von {output}: {exc}")
        return 1

    path_count = len(schema.get("paths", {}))
    _console_print(f"OpenAPI-Schema ({args.server}) mit {path_count} Pfaden geschrieben: {output}")
    return 0


# ---------------------------------------------------------------------------
# Shared sync helper
# ---------------------------------------------------------------------------


def _run_sync(args, default_source, default_target, sync_fn, label: str) -> int:
    """Shared sync runner for audio and video."""
    source = args.source or default_source
    target = args.target or default_target
    operations = sync_fn(source, target, dry_run=args.dry_run)

    if not operations:
        print(f"No {label} files need syncing.")
        return 0

    for op in operations:
        print(f"{op.reason}: {op.source} -> {op.destination}")

    if args.dry_run:
        print(f"Dry run complete: {len(operations)} {label} file(s) would be copied.")
    else:
        print(f"Sync complete: {len(operations)} {label} file(s) copied.")
    return 0


def _resolve_min_severity(args: argparse.Namespace) -> str:
    """Resolve the effective severity threshold for issue-derived commands."""
    return "error" if getattr(args, "only_errors", False) else args.min_severity


def main(argv: Sequence[str] | None = None) -> int:
    """Run the hometools CLI."""
    parser = build_parser()
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
