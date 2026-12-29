#!/usr/bin/env python3
"""Speak every voiced line in src/content/story.ts with Kokoro-82M and write public/voice/<lineId>.ogg.

Setup (once, outside the repo):
    python3 -m venv /path/venv && /path/venv/bin/pip install kokoro-onnx soundfile numpy
    Download kokoro-v1.0.onnx and voices-v1.0.bin from the model-files-v1.0 release of
    github.com/thewh1teagle/kokoro-onnx.
Run from the repo root (needs node 26 and ffmpeg with libopus on PATH):
    /path/venv/bin/python tools/voice/generate.py --models /path/models --cache /path/voice-cache.json

Only lines whose text or voice settings changed are spoken again. Files for removed lines are deleted.
"""

import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[2]
BITRATE = "28k"
TARGET_DB = -19.0  # RMS of the parts that are speech
PEAK_DB = -1.5


def pitch(factor):
    """Shift pitch without changing speed. Kokoro renders at 24 kHz."""
    return f"asetrate={round(24000 * factor)},aresample=24000,atempo={1 / factor:.5f}"


# character -> (kokoro voice, speed, ffmpeg filter). Dialogue stays dry: the game adds radio colour.
CAST = {
    "narrator": ("bm_george", 0.94, "highpass=f=60,bass=g=2:f=140"),
    "bash": ("am_michael", 0.98, f"{pitch(0.95)},bass=g=3:f=160,highpass=f=50"),
    "teller": ("bf_emma", 0.93, "highpass=f=80,treble=g=-1.5:f=6000"),
    "wick": ("af_heart", 1.0, "highpass=f=80,treble=g=-1:f=7000"),
    "dov": ("am_puck", 1.12, f"{pitch(1.04)},highpass=f=90"),
    "greta": ("af_kore", 0.9, f"{pitch(0.95)},bass=g=2.5:f=180"),
    "cassius": ("am_fenrir", 1.1, "highpass=f=90,treble=g=2:f=4500,acompressor=threshold=0.12:ratio=3"),
    "yuna": ("af_bella", 0.97, "highpass=f=90"),
    "rusk": ("bf_isabella", 0.94, f"{pitch(0.97)},highpass=f=70"),
    "ames": ("bm_lewis", 1.0, "highpass=f=70,treble=g=1:f=5000"),
    "warden": ("af_sky", 0.9, "highpass=f=120,aecho=0.8:0.6:14:0.3"),
    "dispatch": ("af_sarah", 1.08, "highpass=f=120,acompressor=threshold=0.15:ratio=3"),
    # Her sister's voice, played back slightly wrong.
    "pale": ("af_heart", 0.86, f"{pitch(0.93)},flanger=delay=3:depth=2:speed=0.3,tremolo=f=6:d=0.18"),
}


def lang_for(voice):
    return "en-gb" if voice.startswith("b") else "en-us"


def voiced_lines():
    out = subprocess.run(
        ["node", str(ROOT / "tools/voice/dump.mjs")], check=True, capture_output=True, text=True
    )
    return json.loads(out.stdout)


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args], check=True)


def normalise(samples, rate):
    """Trim silent edges, level the speech to TARGET_DB and keep peaks under PEAK_DB."""
    frame = rate // 50
    n = len(samples) // frame
    if n == 0:
        return samples
    rms = np.sqrt(np.mean(samples[: n * frame].reshape(n, frame) ** 2, axis=1) + 1e-12)
    loud = np.nonzero(rms > 10 ** (-48 / 20))[0]
    if len(loud) == 0:
        return samples
    start = max(0, loud[0] - 2) * frame
    end = min(n, loud[-1] + 6) * frame
    speech = rms[rms > 10 ** (-40 / 20)]
    level = np.sqrt(np.mean(speech**2)) if len(speech) else rms.max()
    out = samples[start:end] * (10 ** (TARGET_DB / 20) / level)
    ceiling = 10 ** (PEAK_DB / 20)
    knee = ceiling * 0.7
    over = np.abs(out) > knee
    out[over] = np.sign(out[over]) * (knee + (ceiling - knee) * np.tanh((np.abs(out[over]) - knee) / (ceiling - knee)))
    fade = min(len(out) // 2, rate // 100)
    out[:fade] *= np.linspace(0, 1, fade)
    out[-fade:] *= np.linspace(1, 0, fade)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", required=True, type=Path)
    ap.add_argument("--cache", required=True, type=Path)
    ap.add_argument("--out", type=Path, default=ROOT / "public/voice")
    ap.add_argument("--threads", type=int, default=2)
    args = ap.parse_args()

    lines = voiced_lines()
    unknown = sorted({line["who"] for line in lines} - CAST.keys())
    if unknown:
        sys.exit(f"no voice for: {', '.join(unknown)}")

    args.out.mkdir(parents=True, exist_ok=True)
    cache = json.loads(args.cache.read_text()) if args.cache.exists() else {}
    todo = []
    for line in lines:
        key = json.dumps([line["text"], CAST[line["who"]], BITRATE, TARGET_DB])
        digest = hashlib.sha256(key.encode()).hexdigest()[:16]
        target = args.out / f"{line['id']}.ogg"
        if cache.get(line["id"]) != digest or not target.exists():
            todo.append((line, digest, target))
    wanted = {f"{line['id']}.ogg" for line in lines}
    for stale in args.out.glob("*.ogg"):
        if stale.name not in wanted:
            stale.unlink()
    print(f"{len(lines)} voiced lines, {len(todo)} to speak", flush=True)

    if todo:
        import onnxruntime as ort
        from kokoro_onnx import Kokoro

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = args.threads
        opts.inter_op_num_threads = 1
        # Idle threads that spin waste the CPU when the machine is busy.
        opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
        session = ort.InferenceSession(
            str(args.models / "kokoro-v1.0.onnx"), opts, providers=["CPUExecutionProvider"]
        )
        kokoro = Kokoro.from_session(session, str(args.models / "voices-v1.0.bin"))

        with tempfile.TemporaryDirectory() as tmp:
            raw, shaped, level = (os.path.join(tmp, f"{n}.wav") for n in ("raw", "shaped", "level"))
            for i, (line, digest, target) in enumerate(todo, 1):
                voice, speed, chain = CAST[line["who"]]
                samples, rate = kokoro.create(line["text"], voice=voice, speed=speed, lang=lang_for(voice))
                sf.write(raw, samples, rate)
                ffmpeg("-i", raw, "-af", chain, "-ar", str(rate), shaped)
                data, rate = sf.read(shaped, dtype="float32")
                sf.write(level, normalise(data, rate), rate)
                ffmpeg("-i", level, "-ac", "1", "-c:a", "libopus", "-b:a", BITRATE, "-map_metadata", "-1", str(target))
                cache[line["id"]] = digest
                args.cache.write_text(json.dumps(cache, indent=0, sort_keys=True))
                if i % 25 == 0 or i == len(todo):
                    print(f"{i}/{len(todo)}", flush=True)

    cache = {line["id"]: cache[line["id"]] for line in lines}
    args.cache.write_text(json.dumps(cache, indent=0, sort_keys=True))
    size = sum(p.stat().st_size for p in args.out.glob("*.ogg"))
    print(f"{len(lines)} files, {size / 1e6:.2f} MB in {args.out}")


if __name__ == "__main__":
    main()
