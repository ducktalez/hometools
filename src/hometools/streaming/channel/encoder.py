"""ffmpeg command builders for channel playout.

Playout = per item two decoders (raw video, raw audio, same ``-ss``) feeding
Python, plus one persistent encoder per session that turns the uniform raw
stream into fixed 2 s MPEG-TS segments. Every item gets normalized to the
same resolution / fps / sample rate, so the output never changes format.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

SAMPLE_RATE = 48000
CHANNELS = 2
SEGMENT_PATTERN = "seg_%06d.ts"
_BASE = ["ffmpeg", "-hide_banner", "-nostdin", "-nostats", "-loglevel", "error"]


@dataclass(frozen=True)
class OutputFormat:
    """Uniform raw format of the playout stream."""

    width: int = 1280
    height: int = 720
    fps: int = 25
    segment_time: int = 2

    @property
    def frame_bytes(self) -> int:
        return self.width * self.height * 3 // 2

    @property
    def audio_chunk_bytes(self) -> int:
        """s16le stereo bytes per video frame."""
        return SAMPLE_RATE // self.fps * CHANNELS * 2

    @property
    def gop(self) -> int:
        return self.fps * self.segment_time


def _normalize_filter(fmt: OutputFormat) -> str:
    w, h = fmt.width, fmt.height
    return f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p"


def _seek(offset: float) -> list[str]:
    return ["-ss", f"{offset:.3f}"] if offset > 0 else []


def build_video_decode_command(src: Path, stream_index: int, fmt: OutputFormat, *, offset: float = 0.0) -> list[str]:
    """Raw yuv420p frames at ``fmt`` size/fps on stdout."""
    vf = f"{_normalize_filter(fmt)},fps={fmt.fps}"
    return [*_BASE, *_seek(offset), "-i", str(src), "-map", f"0:{stream_index}", "-vf", vf, "-an", "-sn", "-f", "rawvideo", "pipe:1"]


def build_audio_decode_command(src: Path, stream_index: int, *, offset: float = 0.0) -> list[str]:
    """Raw s16le 48 kHz stereo on stdout."""
    return [
        *_BASE,
        *_seek(offset),
        "-i",
        str(src),
        "-map",
        f"0:{stream_index}",
        "-vn",
        "-sn",
        "-af",
        f"aresample={SAMPLE_RATE}",
        "-ac",
        str(CHANNELS),
        "-f",
        "s16le",
        "pipe:1",
    ]


def build_still_command(src: Path, stream_index: int, fmt: OutputFormat) -> list[str]:
    """One raw frame (cover art) on stdout."""
    return [
        *_BASE,
        "-i",
        str(src),
        "-map",
        f"0:{stream_index}",
        "-frames:v",
        "1",
        "-vf",
        _normalize_filter(fmt),
        "-f",
        "rawvideo",
        "pipe:1",
    ]


def _video_codec_args(encoder: str, fmt: OutputFormat) -> tuple[list[str], list[str]]:
    """Return (pre-input args, codec args incl. filter) for *encoder*."""
    keyframes = ["-g", str(fmt.gop), "-keyint_min", str(fmt.gop), "-force_key_frames", f"expr:gte(t,n_forced*{fmt.segment_time})"]
    if encoder == "h264_vaapi":
        return ["-vaapi_device", "/dev/dri/renderD128"], ["-vf", "format=nv12,hwupload", "-c:v", "h264_vaapi", "-qp", "24", *keyframes]
    if encoder == "h264_qsv":
        return [], ["-vf", "format=nv12", "-c:v", "h264_qsv", "-preset", "veryfast", "-global_quality", "25", *keyframes]
    if encoder == "h264_nvenc":
        return [], ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "23", *keyframes]
    return [], [
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        "-maxrate",
        "5M",
        "-bufsize",
        "10M",
        "-sc_threshold",
        "0",
        "-pix_fmt",
        "yuv420p",
        *keyframes,
    ]


def build_playout_encoder_command(out_dir: Path, fmt: OutputFormat, audio_url: str, *, encoder: str = "libx264") -> list[str]:
    """Persistent encoder: raw video on stdin + raw audio from *audio_url*.

    Finished segments are announced as CSV lines (``name,start,end``) on
    stdout; Python renders the live playlist itself.
    """
    raw = ["-probesize", "32", "-analyzeduration", "0"]
    pre, vcodec = _video_codec_args(encoder, fmt)
    return [
        *_BASE,
        *pre,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "yuv420p",
        "-s",
        f"{fmt.width}x{fmt.height}",
        "-framerate",
        str(fmt.fps),
        "-thread_queue_size",
        "16",
        *raw,
        "-i",
        "pipe:0",
        "-f",
        "s16le",
        "-ar",
        str(SAMPLE_RATE),
        "-ac",
        str(CHANNELS),
        "-thread_queue_size",
        "1024",
        *raw,
        "-i",
        audio_url,
        "-map",
        "0:v",
        "-map",
        "1:a",
        *vcodec,
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-f",
        "segment",
        "-segment_time",
        str(fmt.segment_time),
        "-segment_format",
        "mpegts",
        # One mpegts context across segments: continuity counters continue (no "Packet corrupt" at joins).
        "-individual_header_trailer",
        "0",
        "-segment_format_options",
        "mpegts_flags=+resend_headers",
        "-segment_list",
        "pipe:1",
        "-segment_list_type",
        "csv",
        "-reset_timestamps",
        "0",
        str(out_dir / SEGMENT_PATTERN),
    ]


def parse_segment_line(line: str) -> tuple[str, float, float] | None:
    """Parse ``seg_000001.ts,2.000000,4.000000`` from the segment muxer."""
    parts = line.strip().rsplit(",", 2)
    if len(parts) != 3:
        return None
    name = parts[0].strip().strip('"')
    try:
        start, end = float(parts[1]), float(parts[2])
    except ValueError:
        return None
    if not name or end <= start:
        return None
    return Path(name).name, start, end
