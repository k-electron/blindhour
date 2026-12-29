"""Spectrograms, engine order spectra and loop/clipping checks for rendered audio.

usage: analyze.py spectro OUT.png a.wav [b.wav ...]
       analyze.py orders OUT.png RPM a-steady.wav [...]
       analyze.py mix OUT.png fullmix.wav [...]
"""

import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from scipy.io import wavfile
from scipy.signal import spectrogram, welch


def load(path):
    sr, x = wavfile.read(path)
    x = x.astype(np.float64) / 32768.0
    return sr, x.mean(axis=1) if x.ndim > 1 else x


def spectro(out, paths, fmax=8000):
    cols = 3 if len(paths) > 4 else 1
    rows = int(np.ceil(len(paths) / cols))
    fig, axes = plt.subplots(rows, cols, figsize=(6 * cols, 2.6 * rows), squeeze=False)
    for ax in axes.flat:
        ax.axis("off")
    for ax, p in zip(axes.flat, paths):
        sr, x = load(p)
        f, t, s = spectrogram(x, sr, nperseg=4096, noverlap=3072)
        db = 10 * np.log10(s + 1e-12)
        ax.axis("on")
        ax.pcolormesh(t, f, db, vmin=db.max() - 75, vmax=db.max(), shading="auto", cmap="magma")
        ax.set_yscale("symlog", linthresh=200)
        ax.set_ylim(20, fmax)
        ax.set_title(p.split("/")[-1], fontsize=9)
    fig.tight_layout()
    fig.savefig(out, dpi=80)


def orders(out, rpm, paths):
    cols = 3
    rows = int(np.ceil(len(paths) / cols))
    fig, axes = plt.subplots(rows, cols, figsize=(6 * cols, 2.4 * rows), squeeze=False)
    for ax in axes.flat:
        ax.axis("off")
    rev = rpm / 60
    for ax, p in zip(axes.flat, paths):
        sr, x = load(p)
        x = x[sr // 2 :]
        f, s = welch(x, sr, nperseg=32768)
        db = 10 * np.log10(s + 1e-15)
        order = f / rev
        m = order <= 20
        ax.axis("on")
        ax.plot(order[m], db[m], lw=0.7)
        ax.set_ylim(db[m].max() - 60, db[m].max() + 3)
        ax.set_xticks(range(0, 21, 2))
        ax.grid(alpha=0.3)
        ax.set_title(p.split("/")[-1] + " (engine orders)", fontsize=9)
        # power at each half order, to print the strongest
        pk = []
        for k in np.arange(0.5, 14.5, 0.5):
            band = np.abs(order - k) < 0.08
            pk.append((s[band].sum(), k))
        pk.sort(reverse=True)
        top = pk[0][0]
        desc = ", ".join(f"{k:g}:{10 * np.log10(v / top):.0f}dB" for v, k in pk[:5])
        flat = np.exp(np.mean(np.log(s[(f > 60) & (f < 5000)] + 1e-20))) / np.mean(s[(f > 60) & (f < 5000)])
        cen = (f * s).sum() / s.sum()
        print(f"{p.split('/')[-1]:20s} strongest orders {desc} | centroid {cen:.0f} Hz flatness {flat:.3f}")
    fig.tight_layout()
    fig.savefig(out, dpi=80)




def mix(out, paths):
    """Full-mix spectrograms plus spectral balance and section loudness."""
    bands = [(20, 60), (60, 150), (150, 500), (500, 2000), (2000, 6000), (6000, 16000)]
    cols = 2
    rows = int(np.ceil(len(paths) / cols))
    fig, axes = plt.subplots(rows, cols, figsize=(9 * cols, 2.6 * rows), squeeze=False)
    for ax in axes.flat:
        ax.axis("off")
    for ax, p in zip(axes.flat, paths):
        sr, x = wavfile.read(p)
        x = x.astype(np.float64)
        m = x.mean(axis=1)
        f, t, s = spectrogram(m, sr, nperseg=4096, noverlap=2048)
        db = 10 * np.log10(s + 1e-12)
        ax.axis("on")
        ax.pcolormesh(t, f, db, vmin=db.max() - 75, vmax=db.max(), shading="auto", cmap="magma")
        ax.set_yscale("symlog", linthresh=200)
        ax.set_ylim(20, 16000)
        ax.set_title(p.split("/")[-1], fontsize=9)
        pw, pf = welch(m, sr, nperseg=16384)[::-1]
        total = pw.sum()
        bal = " ".join(f"{lo}-{hi}:{10 * np.log10(pw[(pf >= lo) & (pf < hi)].sum() / total):.0f}" for lo, hi in bands)
        seg = len(m) // 8
        rms = " ".join(f"{20 * np.log10(np.sqrt(np.mean(m[i * seg:(i + 1) * seg] ** 2))):.0f}" for i in range(8))
        side = np.sqrt(np.mean((x[:, 0] - x[:, 1]) ** 2)) / np.sqrt(np.mean((x[:, 0] + x[:, 1]) ** 2))
        print(f"{p.split('/')[-1]:14s} dB {bal} | eighths {rms} | side/mid {side:.2f}")
    fig.tight_layout()
    fig.savefig(out, dpi=75)


if __name__ == "__main__":
    command, out, rest = sys.argv[1], sys.argv[2], sys.argv[3:]
    if command == "spectro":
        spectro(out, rest)
    elif command == "mix":
        mix(out, rest)
    else:
        orders(out, float(rest[0]), rest[1:])
