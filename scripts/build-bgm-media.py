#!/usr/bin/env python3
"""
Deterministic BGM Media Builder for AI Werewolf (Lobby + Adaptive Match Soundtrack).

Produces:
- `public/assets/bgm/hongchen-kezhan.mp3`: Mastered Jay Chou "Red Dust Inn"
  pure piano & strings instrumental for the Lobby playlist (`-16 LUFS`).
- `public/assets/bgm/qinghua-ci.mp3`: Synthesized & mastered "Blue and White Porcelain"
  pure Grand Piano instrumental with Guzheng & Dizi accents (`-16 LUFS`).
- `public/assets/bgm/juhua-tai.mp3`: Synthesized & mastered "Chrysanthemum Terrace"
  pure Grand Piano instrumental with Xiao & Guzheng accents (`-16 LUFS`).
- `public/assets/bgm/game-night-bgm.mp3`: "Night Dread", a xun over a low pedal, crickets,
  the watchman's clapper and a music-box lullaby that winds down (`-21 LUFS`).
- `public/assets/bgm/game-night-clock-bgm.mp3`: "Night Clock", a woodblock clock over an
  endlessly rising Shepard tone, drums, guzheng tremolo and an urgent piano (`-19.5 LUFS`).
  The match alternates it with "Night Dread".
- `public/assets/bgm/game-day-bgm.mp3`: "Cold Suspicion", a piano heartbeat and ostinato under
  a rising line, a struck chord into silence, with xiao and guzheng accents (`-21 LUFS`).
- `public/assets/bgm/game-vote-bgm.mp3`: "Exile Countdown", drums, an eighth-note bass and a
  guzheng riff that the piano takes up in octaves (`-19.5 LUFS`).

The synthesized lobby tracks are composed by `scripts/compose-lobby-bgm.swift` (macOS
CoreAudio) and mastered with the same `-16 LUFS` / fade profile as Red Dust Inn.
The match tracks are synthesized and mastered by `scripts/compose-game-bgm.mjs` as periodic
loops. They are encoded here without fades or loudnorm, because either one would break the
seam. Use `--game-only` to rebuild just the match tracks, or `--lobby-only` for lobby tracks.
Requires ffmpeg, ffprobe, node, and (for lobby synthesis) swift.
After a match rebuild, raise `v` in `GAME_BGM_SOURCES` (src/services/gameBgmEngine.ts):
assets are cached as immutable.
"""
from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MASTER_DIR = ROOT / "scripts" / "assets" / "bgm"
COMPOSE_LOBBY = ROOT / "scripts" / "compose-lobby-bgm.swift"
COMPOSE_GAME = ROOT / "scripts" / "compose-game-bgm.mjs"
OUT_DIR = ROOT / "public" / "assets" / "bgm"
FFMPEG = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
FFPROBE = shutil.which("ffprobe") or "/opt/homebrew/bin/ffprobe"
NODE = shutil.which("node") or "/usr/local/bin/node"
SWIFT = shutil.which("swift") or "/usr/bin/swift"


@dataclass(frozen=True)
class BgmSpec:
    slug: str
    title: str
    master_stem: str
    target_lufs: float = -16.0
    fade_in_sec: float = 0.85
    fade_out_sec: float = 1.80
    bitrate: str = "128k"


LOBBY_TRACK_SPECS: tuple[BgmSpec, ...] = (
    BgmSpec(
        slug="hongchen-kezhan",
        title="Red Dust Inn (Jianghu Instrumental)",
        master_stem="hongchen-kezhan-master",
    ),
)

SYNTH_LOBBY_SPECS: tuple[tuple[str, BgmSpec], ...] = (
    (
        "qinghua-ci-raw.wav",
        BgmSpec(
            slug="qinghua-ci",
            title="Blue and White Porcelain (Jianghu Instrumental)",
            master_stem="qinghua-ci-raw",
        ),
    ),
    (
        "juhua-tai-raw.wav",
        BgmSpec(
            slug="juhua-tai",
            title="Chrysanthemum Terrace (Jianghu Instrumental)",
            master_stem="juhua-tai-raw",
        ),
    ),
)

GAME_TRACKS: tuple[tuple[str, str, str], ...] = (
    ("game-night-raw.wav", "game-night-bgm", "Night Dread"),
    ("game-night-clock-raw.wav", "game-night-clock-bgm", "Night Clock"),
    ("game-day-raw.wav", "game-day-bgm", "Cold Suspicion"),
    ("game-vote-raw.wav", "game-vote-bgm", "Exile Countdown"),
)


def find_master_file(stem: str) -> Path | None:
    for ext in (".m4a", ".flac", ".wav", ".mp3", ".ogg", ".aac"):
        candidate = MASTER_DIR / f"{stem}{ext}"
        if candidate.exists():
            return candidate
    return None


def probe_duration(path: Path) -> float:
    out = subprocess.check_output(
        [
            FFPROBE,
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        text=True,
    ).strip()
    return float(out)


def encode_mp3(in_path: Path, out_slug: str, title: str, bitrate: str, filters: str | None = None) -> Path:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / f"{out_slug}.mp3"
    subprocess.run(
        [
            FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(in_path),
            "-vn",
            "-map_metadata", "-1",
            "-metadata", f"title={title}",
            "-metadata", "artist=AI Werewolf Jianghu Ensemble",
            *(["-af", filters] if filters else []),
            "-ar", "44100",
            "-ac", "2",
            "-c:a", "libmp3lame",
            "-b:a", bitrate,
            str(out_path),
        ],
        check=True,
    )
    size_kb = out_path.stat().st_size / 1024.0
    print(f"[bgm] {out_path.relative_to(ROOT)} ({probe_duration(out_path):.1f}s, {size_kb:.1f} KB)")
    return out_path


def master_filters(spec: BgmSpec, in_path: Path) -> str:
    fade_out_start = max(0.0, probe_duration(in_path) - spec.fade_out_sec)
    return (
        f"highpass=f=32,"
        f"loudnorm=I={spec.target_lufs}:TP=-1.5:LRA=12,"
        f"afade=t=in:st=0:d={spec.fade_in_sec:.2f}:curve=qsin,"
        f"afade=t=out:st={fade_out_start:.2f}:d={spec.fade_out_sec:.2f}:curve=qsin"
    )


def main() -> int:
    only_game = "--game-only" in sys.argv
    only_lobby = "--lobby-only" in sys.argv
    only_synth_lobby = "--synth-lobby-only" in sys.argv
    if not only_game:
        if not only_synth_lobby:
            for spec in LOBBY_TRACK_SPECS:
                master = find_master_file(spec.master_stem)
                if master is None:
                    raise FileNotFoundError(
                        f"Missing master audio for {spec.slug} under {MASTER_DIR}/{spec.master_stem}.*"
                    )
                encode_mp3(master, spec.slug, spec.title, spec.bitrate, master_filters(spec, master))

        with tempfile.TemporaryDirectory(prefix="aiwerewolf-lobby-bgm-") as tmp:
            subprocess.run([SWIFT, str(COMPOSE_LOBBY), tmp], check=True)
            for raw_name, spec in SYNTH_LOBBY_SPECS:
                raw_path = Path(tmp) / raw_name
                encode_mp3(raw_path, spec.slug, spec.title, spec.bitrate, master_filters(spec, raw_path))

    if not only_lobby and not only_synth_lobby:
        with tempfile.TemporaryDirectory(prefix="aiwerewolf-bgm-") as tmp:
            subprocess.run([NODE, str(COMPOSE_GAME), tmp], check=True)
            for raw_name, slug, title in GAME_TRACKS:
                encode_mp3(Path(tmp) / raw_name, slug, title, bitrate="112k")
    return 0


if __name__ == "__main__":
    sys.exit(main())
