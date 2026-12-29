"""Small offline synthesizer: band-limited oscillators, drums, effects and a circular song canvas.

Everything is periodic: notes and effect tails that run past the end wrap to the start,
so each rendered stem loops without a seam.
"""

import numpy as np
from scipy.signal import butter, fftconvolve, lfilter, sosfilt

SR = 48000
TAU = 2 * np.pi

NAMES = {"C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5, "F#": 6,
         "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11}


def midi(name):
    """'C#4' -> 61."""
    return NAMES[name[:-1]] + 12 * (int(name[-1]) + 1)


def hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def seconds(n):
    return np.arange(n) / SR


def noise(n, seed):
    return np.random.default_rng(seed).uniform(-1, 1, n)


def filt(x, kind, f, order=2):
    nyq = SR / 2
    if kind == "bp":
        wn = [max(f[0], 10) / nyq, min(f[1], nyq * 0.95) / nyq]
        sos = butter(order, wn, "bandpass", output="sos")
    else:
        sos = butter(order, min(max(f, 10), nyq * 0.95) / nyq, {"lp": "low", "hp": "high"}[kind], output="sos")
    return sosfilt(sos, x, axis=0)


def resonant(x, cutoff, q, block=64):
    """Resonant lowpass with a time-varying cutoff (array, same length as x)."""
    out = np.empty_like(x)
    zi = np.zeros(2)
    for i in range(0, len(x), block):
        f = min(max(cutoff[i], 30.0), SR * 0.42)
        w = TAU * f / SR
        alpha = np.sin(w) / (2 * q)
        c = np.cos(w)
        a0 = 1 + alpha
        b = np.array([(1 - c) / 2, 1 - c, (1 - c) / 2]) / a0
        a = np.array([1.0, -2 * c / a0, (1 - alpha) / a0])
        out[i:i + block], zi = lfilter(b, a, x[i:i + block], zi=zi)
    return out


def _blep(p, dt):
    out = np.zeros_like(p)
    lo = p < dt
    t = p[lo] / dt[lo]
    out[lo] = t + t - t * t - 1
    hi = p > 1 - dt
    t = (p[hi] - 1) / dt[hi]
    out[hi] = t * t + t + t + 1
    return out


def saw(freq, n, phase=0.0):
    f = np.broadcast_to(freq, n).astype(float)
    dt = f / SR
    p = (np.cumsum(dt) + phase) % 1.0
    return 2 * p - 1 - _blep(p, dt)


def square(freq, n, phase=0.0, width=0.5):
    return 0.5 * (saw(freq, n, phase) - saw(freq, n, phase + width))


def sine(freq, n, phase=0.0):
    f = np.broadcast_to(freq, n).astype(float)
    return np.sin(TAU * (np.cumsum(f) / SR + phase))


def adsr(n, a, d, s, r):
    """Envelope over n samples; the release happens inside the last r seconds."""
    t = seconds(n)
    dur = n / SR
    env = np.where(t < a, t / max(a, 1e-4), s + (1 - s) * np.exp(-(t - a) / max(d, 1e-4)))
    rel = np.clip((dur - t) / max(r, 1e-4), 0, 1)
    return env * rel


def pan(x, p):
    """Mono to stereo, equal power. p in -1..1."""
    a = (p + 1) * np.pi / 4
    return np.stack([x * np.cos(a), x * np.sin(a)], axis=1) * 1.414


def drive(x, amount):
    return np.tanh(x * amount) / np.tanh(amount)


# ------------------------------------------------------------------ drums

def kick(punch=1.0, tail=0.32, seed=1, dirt=1.4):
    n = int(SR * (tail * 2.2))
    t = seconds(n)
    f = 46 + 120 * np.exp(-t / 0.028) + 260 * np.exp(-t / 0.004)
    body = sine(f, n) * np.exp(-t / tail * 1.6)
    click = filt(noise(n, seed), "bp", (1500, 6000)) * np.exp(-t / 0.004) * 0.35 * punch
    return pan(drive(body + click, dirt) * adsr(n, 0.001, 9, 1, 0.03), 0)


def snare(tone=190, tail=0.17, seed=2, bright=1.0):
    n = int(SR * 0.55)
    t = seconds(n)
    body = (sine(tone * (1 + 0.6 * np.exp(-t / 0.012)), n) * np.exp(-t / 0.07)
            + 0.5 * sine(tone * 1.74, n) * np.exp(-t / 0.045))
    hiss = filt(noise(n, seed), "bp", (1400, 9500 * bright))
    hiss *= np.exp(-t / tail) * np.minimum(1, t / 0.001)
    return pan(drive(body * 0.85 + hiss * 0.9, 1.7) * adsr(n, 0.001, 9, 1, 0.05), 0)


def clap(seed=3):
    n = int(SR * 0.45)
    t = seconds(n)
    env = sum(np.where(t >= d, np.exp(-(t - d) / 0.006), 0) for d in (0, 0.011, 0.022))
    env = env + np.where(t >= 0.03, np.exp(-(t - 0.03) / 0.11), 0)
    left = filt(noise(n, seed), "bp", (900, 5200)) * env
    right = filt(noise(n, seed + 1), "bp", (900, 5200)) * env
    return np.stack([left, right], axis=1) * 0.8


def hat(open_=0.0, seed=4, p=0.15):
    decay = 0.022 + open_ * 0.22
    n = int(SR * (decay * 6))
    t = seconds(n)
    metal = sum(square(f, n, i * 0.13) for i, f in enumerate((3217, 4523, 5381, 6607, 8011, 9431)))
    x = filt(noise(n, seed) * 0.8 + metal * 0.3, "hp", 7200, 3)
    return pan(x * np.exp(-t / decay) * np.minimum(1, t / 0.0006), p)


def crash(seed=5, length=2.6):
    n = int(SR * length)
    t = seconds(n)
    env = np.exp(-t / (length * 0.3)) * np.minimum(1, t / 0.002) * np.clip((length - t) / 0.2, 0, 1)
    left = filt(noise(n, seed), "hp", 3800) * env
    right = filt(noise(n, seed + 1), "hp", 3800) * env
    return np.stack([left, right], axis=1)


def tom(m, p=0.0):
    n = int(SR * 0.6)
    t = seconds(n)
    f = hz(m) * (1 + 0.8 * np.exp(-t / 0.03))
    x = sine(f, n) * np.exp(-t / 0.16) + filt(noise(n, m), "bp", (300, 2500)) * np.exp(-t / 0.02) * 0.4
    return pan(drive(x, 1.5) * adsr(n, 0.001, 9, 1, 0.1), p)


def clank(f=340, seed=6, decay=0.18, p=0.3):
    """Industrial metal hit: ring-modulated inharmonic partials."""
    n = int(SR * decay * 5)
    t = seconds(n)
    x = sine(f, n) * sine(f * 2.756, n) + 0.6 * sine(f * 5.4, n) * sine(f * 1.93, n)
    x += filt(noise(n, seed), "bp", (2000, 7000)) * np.exp(-t / 0.012)
    return pan(drive(x, 2.2) * np.exp(-t / decay) * adsr(n, 0.001, 9, 1, 0.05), p)


def boom(f=38, length=2.4):
    n = int(SR * length)
    t = seconds(n)
    x = sine(f * (1 + 2.2 * np.exp(-t / 0.05)), n) * np.exp(-t / (length * 0.3))
    x += filt(noise(n, 9), "lp", 420) * np.exp(-t / 0.35) * 0.8
    return pan(drive(x, 1.6) * adsr(n, 0.002, 9, 1, 0.4), 0)


def riser(length, seed=8, top=9000):
    n = int(SR * length)
    k = seconds(n) / length
    cut = 250 * (top / 250) ** k
    left = resonant(noise(n, seed), cut, 2.5)
    right = resonant(noise(n, seed + 1), cut * 1.07, 2.5)
    return np.stack([left, right], axis=1) * (k ** 2 * np.clip((1 - k) / 0.02, 0, 1))[:, None]


# ------------------------------------------------------------- instruments

def sub(m, dur, glide_from=None):
    n = int(SR * dur)
    f = np.full(n, hz(m))
    if glide_from is not None:
        t = seconds(n)
        f = hz(m) + (hz(glide_from) - hz(m)) * np.exp(-t / 0.04)
    x = sine(f, n) + 0.12 * sine(f * 2, n)
    return pan(drive(x, 1.3) * adsr(n, 0.005, 9, 1, 0.02), 0)


def reese(m, dur, cutoff=900, wobble=0.0, rate=2.0, grit=2.6, detune=0.22, q=1.1):
    """Detuned saw bass with optional filter movement; mids spread wide, low end kept mono."""
    n = int(SR * dur)
    t = seconds(n)
    f = hz(m)
    a = saw(f * 2 ** (detune / 12), n, 0.1) + saw(f, n, 0.55) * 0.6
    b = saw(f * 2 ** (-detune / 12), n, 0.8) + saw(f, n, 0.3) * 0.6
    cut = cutoff * (1 + wobble * np.sin(TAU * rate * t - np.pi / 2))
    env = adsr(n, 0.006, 9, 1, 0.025)
    left = drive(resonant(a * 0.5, cut, q), grit)
    right = drive(resonant(b * 0.5, cut * 1.04, q), grit)
    mid = (left + right) / 2
    side = filt((left - right) / 2, "hp", 250)
    return np.stack([mid + side, mid - side], axis=1) * env[:, None]


def pluckbass(m, dur, cutoff=380, amount=2600, decay=0.11, q=2.0):
    n = int(SR * dur)
    t = seconds(n)
    f = hz(m)
    x = saw(f, n) * 0.6 + square(f * 1.003, n) * 0.6 + sine(f / 2, n) * 0.35
    y = resonant(x, cutoff + amount * np.exp(-t / decay), q)
    return pan(drive(y, 1.8) * adsr(n, 0.003, 0.25, 0.7, 0.03), 0)


def pad(notes, dur, cutoff=1800, attack=0.5, release=0.8, voices=5, spread=0.14, seed=12):
    """Supersaw chord, decorrelated left/right."""
    n = int(SR * dur)
    rng = np.random.default_rng(seed)
    out = np.zeros((n, 2))
    for m in notes:
        for v in range(voices):
            d = (v / (voices - 1) - 0.5) * 2 * spread
            vib = 1 + 0.0015 * np.sin(TAU * (0.21 + 0.05 * v) * seconds(n) + rng.uniform(0, TAU))
            out += pan(saw(hz(m + d) * vib, n, rng.uniform()), (v / (voices - 1) - 0.5) * 1.7)
    out /= voices * max(1, len(notes)) ** 0.6
    out = filt(out, "lp", cutoff)
    out = filt(out, "hp", 150)
    return out * adsr(n, attack, 9, 1, release)[:, None]


def choir(notes, dur, attack=0.8, release=1.0, seed=13):
    """Saws through vowel formants: an eerie wordless choir."""
    n = int(SR * dur)
    rng = np.random.default_rng(seed)
    src = np.zeros((n, 2))
    t = seconds(n)
    for m in notes:
        for v in range(6):
            vib = 1 + 0.006 * np.sin(TAU * (4.6 + rng.uniform(-0.8, 0.8)) * t + rng.uniform(0, TAU))
            src += pan(saw(hz(m + rng.uniform(-0.12, 0.12)) * vib, n, rng.uniform()), rng.uniform(-0.8, 0.8))
    src /= 3.5 * len(notes)
    out = (filt(src, "bp", (620, 820)) * 1.6 + filt(src, "bp", (1050, 1300)) * 0.9
           + filt(src, "bp", (2500, 3100)) * 0.35 + filt(src, "lp", 350) * 0.3)
    return out * adsr(n, attack, 9, 1, release)[:, None]


def lead(m, dur, glide_from=None, cutoff=3800, vib=0.012, p=0.0, sq=0.5):
    n = int(SR * (dur + 0.06))
    t = seconds(n)
    f = np.full(n, hz(m))
    if glide_from is not None:
        f = hz(m) + (hz(glide_from) - hz(m)) * np.exp(-t / 0.03)
    f = f * (1 + vib * np.sin(TAU * 5.4 * t) * np.clip((t - 0.18) / 0.3, 0, 1))
    x = saw(f, n) * 0.55 + square(f * 1.006, n, 0.2, 0.42) * sq + saw(f * 0.5, n, 0.6) * 0.2
    y = resonant(x, cutoff * (0.55 + 0.45 * np.exp(-t / 0.25)), 1.3)
    return pan(y * adsr(n, 0.012, 0.3, 0.75, 0.07), p)


def pluck(m, dur, cutoff=900, amount=4200, decay=0.07, p=0.0):
    n = int(SR * max(dur, 0.09))
    t = seconds(n)
    f = hz(m)
    x = square(f, n, 0.1, 0.35) + saw(f * 1.004, n, 0.5) * 0.7
    y = resonant(x, cutoff + amount * np.exp(-t / decay), 1.6)
    return pan(y * np.exp(-t / (decay * 2.6)) * adsr(n, 0.002, 9, 1, 0.02), p)


def stab(notes, dur, cutoff=700, amount=5200, decay=0.12):
    """Brassy chord hit."""
    n = int(SR * dur)
    t = seconds(n)
    out = np.zeros((n, 2))
    for i, m in enumerate(notes):
        for d, side in ((-0.09, -0.7), (0.09, 0.7), (0.0, 0.0)):
            out += pan(saw(hz(m + d), n, 0.17 * i + d), side)
    cut = cutoff + amount * np.exp(-t / decay)
    out = np.stack([resonant(out[:, 0], cut, 1.4), resonant(out[:, 1], cut, 1.4)], axis=1)
    return drive(out / (1.7 * len(notes) ** 0.5), 1.6) * adsr(n, 0.008, 0.2, 0.6, 0.05)[:, None]


def keys(m, dur, p=0.0, bright=2.2):
    """FM electric piano / glass bell."""
    n = int(SR * dur)
    t = seconds(n)
    f = hz(m)
    mod = np.sin(TAU * f * t) * bright * np.exp(-t / 0.35)
    x = np.sin(TAU * f * t + mod) + 0.25 * np.sin(TAU * f * 2.001 * t + 0.5 * mod)
    x += 0.12 * np.sin(TAU * f * 7.01 * t) * np.exp(-t / 0.05)
    return pan(x * np.exp(-t / (dur * 0.6)) * adsr(n, 0.004, 9, 1, 0.08), p)


def bell(m, dur, p=0.0):
    """Detuned music-box tone."""
    n = int(SR * dur)
    t = seconds(n)
    f = hz(m)
    x = (np.sin(TAU * f * t) + 0.45 * np.sin(TAU * f * 2.756 * t) * np.exp(-t / 0.2)
         + 0.2 * np.sin(TAU * f * 5.4 * t) * np.exp(-t / 0.08) + 0.5 * np.sin(TAU * f * 1.006 * t))
    return pan(x * np.exp(-t / (dur * 0.35)) * adsr(n, 0.002, 9, 1, 0.1), p)


# ------------------------------------------------------------------ canvas

class Song:
    def __init__(self, bpm, bars, stems):
        self.bpm = bpm
        self.bars = bars
        self.beat = 60.0 / bpm
        self.n = int(round(bars * 4 * self.beat * SR))
        self.stems = stems
        self.tracks = {}
        self.kicks = []

    def t(self, bar, beat=0.0):
        """Sample index of a bar/beat position (both zero based)."""
        return int(round((bar * 4 + beat) * self.beat * SR))

    def dur(self, beats):
        return beats * self.beat

    def track(self, stem, name):
        key = (stem, name)
        if key not in self.tracks:
            self.tracks[key] = np.zeros((self.n, 2))
        return self.tracks[key]

    def add(self, stem, name, at, sig, gain=1.0):
        buf = self.track(stem, name)
        at %= self.n
        i = 0
        while i < len(sig):
            start = (at + i) % self.n
            chunk = min(len(sig) - i, self.n - start)
            buf[start:start + chunk] += sig[i:i + chunk] * gain
            i += chunk

    # ---- periodic effects, applied to one track ----

    def periodic(self, stem, name, fn):
        """Run a causal process over two periods and keep the second (steady state)."""
        buf = self.track(stem, name)
        doubled = np.concatenate([buf, buf])
        self.tracks[(stem, name)] = fn(doubled)[self.n:]

    def eq(self, stem, name, kind, f, order=2):
        self.periodic(stem, name, lambda x: filt(x, kind, f, order))

    def saturate(self, stem, name, amount):
        buf = self.track(stem, name)
        peak = np.max(np.abs(buf)) or 1.0
        self.tracks[(stem, name)] = drive(buf / peak, amount) * peak

    def reverb(self, stem, name, decay=1.6, mix=0.25, damp=5000, predelay=0.02, gate=None, seed=21):
        buf = self.track(stem, name)
        n = int(SR * (gate or decay * 1.6))
        t = seconds(n)
        env = np.exp(-t / (decay / 3.0))
        if gate:
            env = np.clip((gate - t) / 0.03, 0, 1) * (1 - 0.35 * t / gate)
        pre = np.zeros(int(SR * predelay))
        wet = np.zeros_like(buf)
        for ch in range(2):
            ir = filt(noise(n, seed + ch), "lp", damp) * env
            ir = np.concatenate([pre, ir])
            ir /= np.sqrt(np.sum(ir ** 2))
            full = fftconvolve(buf[:, ch], ir)
            # wrap the tail: circular convolution
            out = full[:self.n].copy()
            rest = full[self.n:]
            while len(rest):
                m = min(len(rest), self.n)
                out[:m] += rest[:m]
                rest = rest[m:]
            wet[:, ch] = out
        wet = filt(wet, "hp", 220)
        self.tracks[(stem, name)] = buf + wet * mix

    def delay(self, stem, name, beats=0.75, feedback=0.42, mix=0.35, damp=3800, ping=True):
        buf = self.track(stem, name)
        d = int(round(beats * self.beat * SR))
        echo = filt(filt(buf, "lp", damp), "hp", 300)
        total = np.zeros_like(buf)
        g = 1.0
        for k in range(1, 7):
            g_k = g * (1.0 if k == 1 else feedback ** (k - 1))
            tap = np.roll(echo, d * k, axis=0) * g_k
            if ping and k % 2:
                tap = tap[:, ::-1] * np.array([1.25, 0.6])
            elif ping:
                tap = tap * np.array([1.25, 0.6])
            total += tap
        self.tracks[(stem, name)] = buf + total * mix

    def pump(self, stem, name, depth=0.6, release=0.22):
        """Sidechain duck keyed by the kick pattern."""
        if not self.kicks:
            return
        env = np.ones(self.n)
        n = int(SR * release * 2.5)
        t = seconds(n)
        shape = 1 - depth * np.exp(-t / (release / 2.2)) * np.minimum(1, t / 0.004)
        for k in self.kicks:
            idx = (k + np.arange(n)) % self.n
            env[idx] = np.minimum(env[idx], shape)
        self.tracks[(stem, name)] = self.track(stem, name) * env[:, None]

    def gain(self, stem, name, db):
        self.tracks[(stem, name)] = self.track(stem, name) * 10 ** (db / 20)

    def level(self, stem, name, rms_db):
        """Set a track's loudness by its active RMS (ignores silent stretches)."""
        buf = self.track(stem, name)
        mono = buf.mean(axis=1)
        block = SR // 10
        r = np.array([np.sqrt(np.mean(mono[i:i + block] ** 2)) for i in range(0, len(mono), block)])
        active = r[r > r.max() * 0.1] if r.max() > 0 else r
        now = np.sqrt(np.mean(active ** 2)) or 1.0
        self.tracks[(stem, name)] = buf * (10 ** (rms_db / 20) / now)

    def mixdown(self):
        out = {s: np.zeros((self.n, 2)) for s in self.stems}
        for (stem, _), buf in self.tracks.items():
            out[stem] += buf
        for s in out:
            doubled = np.concatenate([out[s], out[s]])
            out[s] = filt(doubled, "hp", 30)[self.n:]
        return out


def limiter_gain(mix, ceiling, release=0.12, look=0.004):
    """Gain curve that keeps |mix| under ceiling, computed circularly."""
    from scipy.ndimage import minimum_filter1d, uniform_filter1d

    peak = np.max(np.abs(mix), axis=1)
    want = np.minimum(1.0, ceiling / np.maximum(peak, 1e-9))
    w = int(SR * look)
    held = minimum_filter1d(want, size=w * 2 + 1, mode="wrap")
    # exponential release, run twice round the loop so the state is periodic
    a = np.exp(-1.0 / (release * SR))
    g = 1.0
    out = np.empty_like(held)
    for _ in range(2):
        for i, h in enumerate(held):
            g = h if h < g else h + (g - h) * a
            out[i] = g
    return uniform_filter1d(out, size=w, mode="wrap")
