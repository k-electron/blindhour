"""The Blindhour soundtrack. All material is original to this project.

A recurring figure (a rising fourth, then two steps up: "A D E F" in D minor) is the theme of
Wick, the missing sister. It is stated plainly on the title, hinted at in free roam, and comes
back as a cold music box for the Pale Car.

Stems: 0 = bed (harmony and bass), 1 = drums, 2 = lead. The title uses bed + top only.
"""

from synthlib import (SR, Song, bell, boom, choir, clank, clap, crash, hat, keys, kick, lead,
                      midi, pad, pluck, pluckbass, reese, riser, snare, stab, sub, tom)


def notes(text):
    return [midi(x) for x in text.split()]


def phrase(song, stem, track, bar, text, voice, gain=1.0, transpose=0, legato=1.0):
    """'A4:1.5 -:.5 D5:1' = note:beats, '-' rests, '~' before a note slides into it."""
    beat = 0.0
    last = None
    for token in text.split():
        if token == "|":
            continue
        name, length = token.split(":")
        length = float(length)
        if name != "-":
            slide = name.startswith("~")
            m = midi(name.lstrip("~")) + transpose
            sig = voice(m, song.dur(length) * legato, last if slide else None)
            song.add(stem, track, song.t(bar, beat), sig, gain)
            last = m
        beat += length


def drum(song, stem, track, bar, beats, sig, gain=1.0):
    for b in beats:
        song.add(stem, track, song.t(bar, b), sig, gain)


def kicks(song, stem, bar, beats, sig, gain=1.0, key=True):
    for b in beats:
        song.add(stem, "kick", song.t(bar, b), sig, gain)
        if key:
            song.kicks.append(song.t(bar, b) % song.n)


def fill(song, stem, bar, start=2.0, step=0.25, pitches=(50, 50, 47, 47, 43, 43, 40, 40)):
    b = start
    i = 0
    while b < 4:
        song.add(stem, "toms", song.t(bar, b), tom(pitches[i % len(pitches)], (i % 8) / 5 - 0.6), 0.9)
        b += step
        i += 1


def keyed(v):
    return lambda m, d, g: keys(m, d + 0.5, **v)


# --------------------------------------------------------------------- title

def title():
    s = Song(84, 24, ["bed", "top"])
    dm, bb = notes("D3 A3 E4 F4"), notes("A#2 F3 A3 D4")
    gm, asus, a = notes("G3 A#3 D4 A4"), notes("A2 E3 A3 D4"), notes("A2 E3 G3 C#4")
    f, c = notes("F3 A3 C4 E4"), notes("C3 G3 D4 E4")
    chords = [dm, dm, bb, bb, gm, gm, asus, a] * 2 + [f, f, c, c, gm, gm, asus, a]
    for bar, ch in enumerate(chords):
        s.add("bed", "pad", s.t(bar), pad(ch, s.dur(4) + 0.5, 1500 if bar < 16 else 2300, 0.6, 0.6))
        root = ch[0] - 12 if ch[0] >= 45 else ch[0]
        s.add("bed", "sub", s.t(bar), sub(root, s.dur(4)), 0.9)
        up = [n + 12 for n in ch]
        for i, idx in enumerate((0, 1, 2, 3, 2, 1, 2, 3)):
            s.add("bed", "keys", s.t(bar, i * 0.5), keys(up[idx], 1.3, p=(i % 4 - 1.5) * 0.3, bright=1.4),
                  1.0 if i % 4 == 0 else 0.65)

    theme = ("A4:1.5 D5:.5 E5:1 F5:1 | E5:2.5 D5:.5 C5:1",
             "D5:1.5 C5:.5 A4:2 | F4:1 G4:1 A4:2",
             "A#4:1.5 D5:.5 F5:1 G5:1 | F5:2 D5:2",
             "E5:3 D5:1 | C#5:4")
    soft = lambda m, d, g: lead(m, d, g, cutoff=2400, vib=0.016, sq=0.3)
    bellv = lambda m, d, g: bell(m, d + 1.2)
    # A: the theme alone on glass; B: on the lead over half-time drums; C: answered higher.
    for i, line in enumerate(theme):
        phrase(s, "top", "bell", i * 2, line, bellv, 0.8)
        phrase(s, "top", "lead", 8 + i * 2, line, soft)
        phrase(s, "top", "bell", 8 + i * 2, line, bellv, 0.3, 12)
    lift = ("C5:1.5 F5:.5 G5:1 A5:1 | G5:3 F5:1",
            "E5:1.5 G5:.5 C6:2 | A#5:1 A5:1 G5:2",
            "A#4:1.5 D5:.5 F5:1 A#5:1 | A5:2 F5:2",
            "D5:1.5 E5:.5 A5:2 | ~E5:4")
    for i, line in enumerate(lift):
        phrase(s, "top", "lead", 16 + i * 2, line, soft)
    for bar in range(8, 24):
        kicks(s, "top", bar, [0, 2.5] if bar % 2 == 0 else [0, 1.75, 2.5], kick(0.6, 0.4), key=False)
        drum(s, "top", "snare", bar, [2], snare(175, 0.22))
        for i in range(8):
            drum(s, "top", "hat", bar, [i * 0.5], hat(0.0, 4 + i), 1.0 if i % 2 == 0 else 0.55)
    for bar in (0, 8, 16):
        s.add("bed", "boom", s.t(bar), boom(36, 3.0))
    s.add("bed", "riser", s.t(15), riser(s.dur(4)))
    s.add("bed", "riser", s.t(23), riser(s.dur(4), 18, 5000), 0.6)
    fill(s, "top", 15, 3.0)

    s.level("bed", "pad", -20)
    s.level("bed", "sub", -21)
    s.level("bed", "keys", -26)
    s.level("bed", "boom", -20)
    s.level("bed", "riser", -30)
    s.level("top", "lead", -20)
    s.level("top", "bell", -27)
    s.level("top", "kick", -17)
    s.level("top", "snare", -20)
    s.level("top", "hat", -33)
    s.level("top", "toms", -23)
    s.reverb("bed", "pad", 3.0, 0.35)
    s.reverb("bed", "keys", 2.6, 0.55)
    s.delay("bed", "keys", 0.75, 0.4, 0.3)
    s.reverb("top", "lead", 2.4, 0.4)
    s.delay("top", "lead", 0.75, 0.35, 0.28)
    s.reverb("top", "bell", 3.2, 0.7)
    s.delay("top", "bell", 1.5, 0.45, 0.35)
    s.reverb("top", "snare", 1.8, 0.55, gate=0.42)
    s.reverb("top", "toms", 1.5, 0.35)
    return s


# -------------------------------------------------------------------- cruise

def cruise_a():
    """Sodium Lights: mid-tempo synthwave in A minor."""
    s = Song(100, 32, ["bed", "drums", "lead"])
    am, f = notes("A3 C4 E4 B4"), notes("F3 A3 C4 E4")
    c, g = notes("G3 C4 E4 G4"), notes("G3 B3 D4 A4")
    dm, e = notes("A3 D4 F4 A4"), notes("G#3 B3 E4 G#4")
    roots = {"am": (am, 45), "f": (f, 41), "c": (c, 48), "g": (g, 43), "dm": (dm, 38), "e": (e, 40)}
    order = (["am", "f", "c", "g"] * 2 + ["dm", "am", "f", "e"] * 2 + ["am", "f", "c", "g"] * 2
             + ["f", "g", "am", "am", "f", "g", "e", "e"])
    for bar, name in enumerate(order):
        ch, root = roots[name]
        s.add("bed", "pad", s.t(bar), pad(ch, s.dur(4) + 0.15, 1700, 0.08, 0.25))
        line = [0, 0, 12, 0, 0, 0, 12, 7] if bar % 4 != 3 else [0, 0, 12, 0, 7, 7, 10, 12]
        for i, step in enumerate(line):
            s.add("bed", "bass", s.t(bar, i * 0.5), pluckbass(root + step, s.dur(0.46)), 1.0 if i % 2 == 0 else 0.8)
        for i in range(16):
            tone = ch[(0, 2, 1, 3, 2, 1, 3, 2)[i % 8]] + (12 if i >= 8 else 0)
            s.add("bed", "arp", s.t(bar, i * 0.25),
                  pluck(tone, s.dur(0.25), 700 + 90 * (bar % 8), 3000, 0.05, (i % 4 - 1.5) * 0.45),
                  1.0 if i % 4 == 0 else 0.6)

        drop = bar in (22, 23)  # drums thin out before the last chorus
        if not drop:
            kicks(s, "drums", bar, [0, 2] if bar % 4 != 3 else [0, 2, 2.75], kick(0.8, 0.3))
        drum(s, "drums", "snare", bar, [1, 3], snare(185, 0.16))
        for i in range(0 if drop else 8):
            drum(s, "drums", "hat", bar, [i * 0.5], hat(0.0, 30 + i), 0.9 if i % 2 else 0.55)
        if bar >= 8 and bar % 2:
            drum(s, "drums", "open", bar, [3.5], hat(0.8, 41, -0.25))
        if bar % 8 == 0:
            s.add("drums", "crash", s.t(bar), crash(5 + bar))
        if bar % 8 == 7:
            fill(s, "drums", bar, 2.5 if bar != 31 else 2.0)

    hook = ("-:.5 E5:.5 E5:.5 D5:.5 C5:1 A4:1",
            "-:.5 C5:.5 C5:.5 D5:.5 C5:1 A4:1",
            "-:.5 G4:.5 C5:.5 D5:.5 E5:1.5 D5:.5",
            "D5:2 B4:1 ~G4:1")
    bridge = ("F4:.75 A4:.75 D5:1.5 C5:1", "C5:1.5 B4:.5 A4:2",
              "A4:.75 C5:.75 F5:1.5 E5:1", "E5:2 G#4:1 B4:1",
              "D5:.75 F5:.75 A5:1.5 G5:1", "E5:1.5 D5:.5 C5:2",
              "A4:.75 C5:.75 F5:1.5 A5:1", "~G#5:3 E5:1")
    outro = ("A5:1.5 G5:.5 F5:2", "G5:1.5 F5:.5 D5:2", "E5:3 C5:1", "A4:1 B4:1 C5:1 D5:1",
             "A5:1.5 G5:.5 F5:1 A5:1", "B5:1.5 A5:.5 G5:2", "E5:1 F5:1 E5:1 B4:1", "~G#4:4")
    main = lambda m, d, gl: lead(m, d, gl, cutoff=4200)
    glass = lambda m, d, gl: keys(m, d + 0.6, bright=3.0)
    for bar in (2, 6):
        phrase(s, "lead", "glass", bar, "-:2 E5:.5 A5:.5 B5:.5 C6:.5 | B5:2 G5:2", glass)
    for i, line in enumerate(bridge):
        phrase(s, "lead", "lead", 8 + i, line, main)
    for i, line in enumerate(hook * 2):
        phrase(s, "lead", "lead", 16 + i, line, main)
        if i >= 4:
            phrase(s, "lead", "glass", 16 + i, line, glass, 0.6, 12)
    for i, line in enumerate(outro):
        phrase(s, "lead", "lead", 24 + i, line, main)
    s.add("bed", "riser", s.t(7), riser(s.dur(4)))
    s.add("bed", "riser", s.t(23), riser(s.dur(4), 33))

    for name, db in (("pad", -23), ("bass", -17), ("arp", -28), ("riser", -32)):
        s.level("bed", name, db)
    for name, db in (("kick", -14.5), ("snare", -18), ("hat", -32), ("open", -32), ("crash", -30), ("toms", -20)):
        s.level("drums", name, db)
    s.level("lead", "lead", -20)
    s.level("lead", "glass", -27)
    s.pump("bed", "pad", 0.65, 0.3)
    s.pump("bed", "bass", 0.45, 0.18)
    s.pump("bed", "arp", 0.35, 0.25)
    s.reverb("bed", "pad", 2.2, 0.3)
    s.delay("bed", "arp", 0.75, 0.45, 0.3)
    s.reverb("drums", "snare", 1.6, 0.6, gate=0.34)
    s.reverb("drums", "toms", 1.4, 0.35)
    s.delay("lead", "lead", 0.75, 0.32, 0.25)
    s.reverb("lead", "lead", 2.0, 0.3)
    s.reverb("lead", "glass", 2.6, 0.5)
    return s


def cruise_b():
    """Harbour Fog: broken-beat electro in E minor with electric piano."""
    s = Song(112, 32, ["bed", "drums", "lead"])
    em = (notes("G3 B3 D4 F#4"), 40)
    cm = (notes("G3 B3 D4 E4"), 36)
    am = (notes("G3 B3 C4 E4"), 45)
    b7 = (notes("A3 C4 D#4 F#4"), 35)
    order = [em, em, cm, cm, am, am, b7, b7] * 4
    for bar, (ch, root) in enumerate(order):
        breakdown = 16 <= bar < 20
        for b, d, g in ((0, 1.4, 1.0), (1.75, 0.4, 0.7), (3.5, 0.45, 0.6)):
            for i, n in enumerate(ch):
                s.add("bed", "keys", s.t(bar, b + i * 0.01), keys(n, s.dur(d) + 0.35, p=i * 0.4 - 0.6), g)
        if bar % 2 == 0:
            s.add("bed", "pad", s.t(bar), pad([n + 12 for n in ch[:3]], s.dur(8) + 0.3, 1300, 0.9, 0.9))
        r = root if root >= 36 else root + 12
        for b, d, n in ((0, 1.5, r), (1.75, 0.45, r), (2.5, 0.9, r + 7), (3.5, 0.45, r + 12)):
            s.add("bed", "sub", s.t(bar, b), sub(n, s.dur(d), n - 2 if b == 2.5 else None))
            if not breakdown:
                s.add("bed", "growl", s.t(bar, b), reese(n, s.dur(d), 420, 0.5, 112 / 60, 1.8))

        if not breakdown:
            kicks(s, "drums", bar, [0, 2.25] if bar % 2 == 0 else [0, 0.75, 2.25, 2.75], kick(0.7, 0.28))
            drum(s, "drums", "snare", bar, [1, 3], snare(200, 0.12))
            drum(s, "drums", "clap", bar, [3], clap())
            drum(s, "drums", "ghost", bar, [1.75, 3.75], snare(220, 0.06))
        for i in range(16):
            swing = 0.035 if i % 2 else 0.0
            drum(s, "drums", "hat", bar, [i * 0.25 + swing], hat(0.0, 50 + i % 7, 0.3 if i % 4 < 2 else -0.1),
                 (1.0, 0.35, 0.65, 0.3)[i % 4])
        if bar % 8 == 0:
            s.add("drums", "crash", s.t(bar), crash(15 + bar))
        if bar % 8 == 7:
            drum(s, "drums", "ghost", bar, [2.5, 2.75, 3.25, 3.5], snare(210, 0.07), 1.3)
    lines = ("B4:.5 D5:.5 E5:1 -:.5 G5:.5 F#5:.5 E5:.5 | D5:1 B4:.5 A4:.5 B4:2",
             "G4:.5 B4:.5 C5:1 -:.5 E5:.5 D5:.5 C5:.5 | B4:1.5 G4:.5 E4:2",
             "A4:.5 C5:.5 E5:1 -:.5 G5:.5 E5:.5 C5:.5 | B4:1 C5:.5 E5:.5 A5:2",
             "D#5:.5 F#5:.5 A5:1 G5:.5 F#5:.5 D#5:1 | B4:2 -:1 A4:.5 B4:.5")
    pl = lambda m, d, gl: pluck(m, d + 0.15, 1200, 4500, 0.13)
    singing = lambda m, d, gl: lead(m, d, gl, cutoff=2600, sq=0.25)
    for start, voice, name in ((8, pl, "pluck"), (20, singing, "lead"), (24, pl, "pluck")):
        for i, line in enumerate(lines):
            if start + i * 2 < 32:
                phrase(s, "lead", name, start + i * 2, line, voice)
    for bar in (0, 4, 16):
        phrase(s, "lead", "bells", bar, "-:4 | -:1 B5:.5 -:.5 A5:.5 -:.5 F#5:1",
               lambda m, d, gl: bell(m, d + 1.0))
    s.add("bed", "riser", s.t(19), riser(s.dur(4), 44))

    for name, db in (("keys", -22), ("pad", -27), ("sub", -18), ("growl", -26), ("riser", -32)):
        s.level("bed", name, db)
    for name, db in (("kick", -15), ("snare", -19), ("clap", -24), ("ghost", -30), ("hat", -33), ("crash", -31)):
        s.level("drums", name, db)
    s.level("lead", "pluck", -23)
    s.level("lead", "lead", -22)
    s.level("lead", "bells", -28)
    s.pump("bed", "keys", 0.4, 0.22)
    s.pump("bed", "pad", 0.6, 0.3)
    s.pump("bed", "growl", 0.6, 0.2)
    s.reverb("bed", "keys", 1.8, 0.3)
    s.reverb("bed", "pad", 3.0, 0.45)
    s.reverb("drums", "snare", 1.1, 0.3, gate=0.25)
    s.reverb("drums", "clap", 1.4, 0.4)
    s.delay("lead", "pluck", 0.75, 0.45, 0.4)
    s.reverb("lead", "pluck", 2.2, 0.3)
    s.delay("lead", "lead", 0.75, 0.35, 0.3)
    s.reverb("lead", "lead", 2.4, 0.35)
    s.reverb("lead", "bells", 3.5, 0.8)
    return s


# ---------------------------------------------------------------------- race

def dnb_bar(s, bar, variant=0, ghosts=True):
    kicks(s, "drums", bar, [0, 2.5] if variant == 0 else [0, 0.5, 2.5] if variant == 1 else [0, 2.25, 2.75],
          kick(1.0, 0.22, dirt=1.8))
    drum(s, "drums", "snare", bar, [1, 3], snare(215, 0.14))
    if ghosts:
        drum(s, "drums", "ghost", bar, [1.75, 2.25], snare(230, 0.05))
        if variant == 2:
            drum(s, "drums", "ghost", bar, [3.5, 3.75], snare(230, 0.05))
    for i in range(8):
        drum(s, "drums", "hat", bar, [i * 0.5], hat(0.05 if i % 2 else 0.0, 60 + i), 1.0 if i % 2 else 0.6)
    drum(s, "drums", "hat", bar, [0.75, 2.75, 3.75], hat(0.0, 77, -0.3), 0.35)


def race_a():
    """Redline Psalm: drum and bass in F minor."""
    s = Song(172, 48, ["bed", "drums", "lead"])
    fm, db = (notes("F3 G#3 C4 D#4"), 29), (notes("F3 G#3 C4 C#4"), 37)
    ab, eb = (notes("D#3 G#3 C4 G4"), 32), (notes("D#3 G3 A#3 F4"), 39)
    bbm, c = (notes("F3 G#3 A#3 C#4"), 34), (notes("E3 G3 A#3 C4"), 36)
    a = [fm, fm, db, db, ab, ab, eb, eb]
    b = [bbm, bbm, fm, fm, db, db, c, c]
    order = a + a + b + b + a + a
    for bar, (ch, root) in enumerate(order):
        quiet = 16 <= bar < 24
        build = bar in (22, 23)
        r = root if root >= 29 else root + 12
        if not quiet:
            pattern = ((0, 1.5, 0), (1.75, 0.5, 0), (2.5, 0.75, 12), (3.25, 0.7, 0))
            if bar % 4 == 3:
                pattern = ((0, 0.75, 0), (0.75, 0.75, 0), (1.5, 0.5, 3), (2.0, 0.5, 5), (2.5, 1.4, 7))
            for b0, d, up in pattern:
                s.add("bed", "sub", s.t(bar, b0), sub(r + up, s.dur(d)))
                s.add("bed", "reese", s.t(bar, b0), reese(r + 12 + up, s.dur(d), 1100, 0.55, 172 / 60 / 2, 3.0))
        if bar % 2 == 0:
            s.add("bed", "pad", s.t(bar), pad(ch, s.dur(8) + 0.2, 1400 if not quiet else 2600, 0.2, 0.4))
        if quiet:
            s.add("bed", "psalm", s.t(bar), choir([ch[1] + 12, ch[3] + 12], s.dur(4) + 0.3, 0.3, 0.4))
            s.add("bed", "sub", s.t(bar), sub(r, s.dur(4)), 0.6)

        if quiet:
            if bar >= 20:
                kicks(s, "drums", bar, [0], kick(0.8, 0.35))
            drum(s, "drums", "snare", bar, [3] if not build else [0, 1, 2, 2.5, 3, 3.25, 3.5, 3.75], snare(215, 0.14))
            for i in range(8):
                drum(s, "drums", "hat", bar, [i * 0.5], hat(0.0, 60 + i), 0.6)
        else:
            dnb_bar(s, bar, (0, 0, 1, 2)[bar % 4])
        if bar >= 24 and not quiet:
            for i in range(4):
                drum(s, "drums", "ride", bar, [i + 0.5], hat(0.55, 88, 0.45))
        if bar % 8 == 0:
            s.add("drums", "crash", s.t(bar), crash(25 + bar))
        if bar % 16 == 15:
            fill(s, "drums", bar, 2.0)

        # lead stem: sixteenth arpeggio and off-beat stabs
        if bar >= 8:
            for i in range(16):
                tone = ch[(0, 1, 2, 3, 2, 3, 1, 2)[i % 8]] + 12 + (12 if i % 8 == 6 else 0)
                s.add("lead", "arp", s.t(bar, i * 0.25),
                      pluck(tone, s.dur(0.25), 1100, 3600, 0.04, -0.5 if i % 2 else 0.5),
                      1.0 if i % 3 == 0 else 0.55)
        if not quiet and bar % 2 == 0:
            for b0 in (0, 1.5):
                s.add("lead", "stab", s.t(bar, b0), stab([n + 12 for n in ch], s.dur(0.5)))

    hook = ("C5:.75 C5:.75 F5:.5 -:.5 D#5:.5 C5:1 | G#4:1 A#4:1 C5:2",
            "C#5:.75 C#5:.75 F5:.5 -:.5 G#5:.5 F5:1 | D#5:1 C#5:1 F5:2",
            "D#5:.75 D#5:.75 G#5:.5 -:.5 G5:.5 D#5:1 | C5:1 D#5:1 G5:2",
            "G5:1.5 F5:.5 D#5:2 | A#4:1 D#5:1 G5:1 A#5:1")
    second = ("F5:1.5 G#5:.5 A#5:2 | C#6:1 C6:1 A#5:2",
              "G#5:1.5 F5:.5 C5:2 | F5:1 G5:1 G#5:2",
              "C#5:1.5 F5:.5 G#5:1 C6:1 | A#5:2 G#5:2",
              "E5:1.5 G5:.5 A#5:2 | ~C6:4")
    main = lambda m, d, gl: lead(m, d, gl, cutoff=5200, sq=0.6)
    for start, lines in ((0, hook), (8, hook), (24, second), (32, hook), (40, hook)):
        for i, line in enumerate(lines):
            phrase(s, "lead", "lead", start + i * 2, line, main, legato=0.92)
    for bar in (15, 23, 39, 47):
        s.add("bed", "riser", s.t(bar), riser(s.dur(4), 50 + bar))
    s.add("drums", "boom", s.t(0), boom(41, 1.6))
    s.add("drums", "boom", s.t(24), boom(41, 1.6))

    for name, db_ in (("sub", -18.5), ("reese", -20), ("pad", -26), ("psalm", -24), ("riser", -29)):
        s.level("bed", name, db_)
    for name, db_ in (("kick", -14), ("snare", -15.5), ("ghost", -28), ("hat", -31), ("ride", -34),
                      ("crash", -29), ("toms", -20), ("boom", -20)):
        s.level("drums", name, db_)
    s.level("lead", "arp", -29)
    s.level("lead", "stab", -25)
    s.level("lead", "lead", -20.5)
    s.pump("bed", "reese", 0.55, 0.12)
    s.pump("bed", "sub", 0.45, 0.1)
    s.pump("bed", "pad", 0.7, 0.18)
    s.reverb("bed", "pad", 2.0, 0.35)
    s.reverb("bed", "psalm", 3.2, 0.5)
    s.reverb("drums", "snare", 1.0, 0.3, gate=0.22)
    s.delay("lead", "arp", 0.75, 0.4, 0.3)
    s.reverb("lead", "stab", 1.6, 0.3)
    s.delay("lead", "lead", 0.75, 0.35, 0.25)
    s.reverb("lead", "lead", 1.8, 0.28)
    return s


def race_b():
    """Tarmac Teeth: industrial breakbeat, C minor with a flat second."""
    s = Song(136, 40, ["bed", "drums", "lead"])
    cm, ab, bb = (36, notes("C4 D#4 G4")), (32, notes("C4 D#4 G#4")), (34, notes("D4 F4 A#4"))
    fm, db, g = (29, notes("C4 F4 G#4")), (37, notes("C#4 F4 G#4")), (31, notes("B3 D4 G4"))
    a = [cm, cm, ab, bb] * 2
    b = [fm, fm, db, g] * 2
    order = a + a + b + a + b
    riff = ((0, 0.24, 0), (0.25, 0.24, 0), (0.75, 0.24, 0), (1.0, 0.45, 3), (1.5, 0.24, 0),
            (2.0, 0.24, 0), (2.5, 0.24, -2), (2.75, 0.24, 0), (3.25, 0.24, 1), (3.5, 0.45, 0))
    for bar, (root, ch) in enumerate(order):
        breakdown = 24 <= bar < 28
        r = root if root >= 31 else root + 12
        if not breakdown:
            for b0, d, up in riff:
                s.add("bed", "bass", s.t(bar, b0), reese(r + up + 12, s.dur(d) * 0.92, 1500, 0.3, 4.5, 4.2, 0.14, 1.8))
                s.add("bed", "sub", s.t(bar, b0), sub(r + up, s.dur(d) * 0.9))
        else:
            s.add("bed", "bass", s.t(bar), reese(r + 12, s.dur(4), 900, 0.85, 136 / 60 * (1 + (bar - 24)), 3.5))
            s.add("bed", "sub", s.t(bar), sub(r, s.dur(4)))
        s.add("bed", "drone", s.t(bar), pad([r + 24, r + 31], s.dur(4) + 0.1, 900, 0.1, 0.15, spread=0.3))

        if not breakdown:
            kicks(s, "drums", bar, [0, 0.75, 2.25, 2.5] if bar % 2 == 0 else [0, 1.75, 2.25], kick(1.0, 0.26, dirt=2.4))
            drum(s, "drums", "snare", bar, [1, 3], snare(170, 0.19))
            drum(s, "drums", "clap", bar, [1, 3], clap(9))
            drum(s, "drums", "ghost", bar, [3.75] if bar % 2 == 0 else [2.75, 3.5], snare(240, 0.05))
        else:
            kicks(s, "drums", bar, [0], kick(1.0, 0.4, dirt=2.4))
            drum(s, "drums", "snare", bar, [2], snare(150, 0.25))
            if bar == 27:
                drum(s, "drums", "ghost", bar, [i * 0.25 for i in range(8, 16)], snare(200, 0.08), 1.6)
        for i in range(16):
            drum(s, "drums", "hat", bar, [i * 0.25], hat(0.0, 90 + i % 5, -0.2 if i % 2 else 0.25),
                 (1.0, 0.3, 0.55, 0.3)[i % 4])
        drum(s, "drums", "metal", bar, [2.75], clank(410, 6, 0.09, 0.55))
        if bar % 2:
            drum(s, "drums", "metal", bar, [0.5, 1.5], clank(910, 7, 0.05, -0.55), 0.7)
        if bar % 8 == 0:
            s.add("drums", "crash", s.t(bar), crash(35 + bar))
            drum(s, "drums", "metal", bar, [0], clank(150, 8, 0.5, 0), 1.6)
        if bar % 8 == 7:
            fill(s, "drums", bar, 3.0, 0.25, (45, 45, 41, 38))

        if bar >= 8 and not breakdown:
            hits = (0, 1.5, 2.75) if bar % 2 == 0 else (0.75, 2.0)
            for b0 in hits:
                s.add("lead", "stab", s.t(bar, b0), stab(ch, s.dur(0.45), 500, 4800, 0.09))
    bite = ("G4:.75 ~C5:.75 A#4:.5 G4:1 D#4:.5 F4:.5 | G4:2.5 -:.5 C#5:.5 C5:.5",
            "D#5:.75 ~C5:.75 D#5:.5 F5:1 G5:1 | ~F5:1.5 D#5:.5 D5:2",
            "C5:.75 ~F5:.75 D#5:.5 C5:1 G#4:.5 A#4:.5 | C5:3 -:1",
            "C#5:.75 F5:.75 G#5:.5 F5:2 | ~G5:2 D5:1 B4:1")
    snarl = lambda m, d, gl: lead(m, d, gl, cutoff=3000, vib=0.02, sq=0.8)
    for start in (16, 32):
        for i, line in enumerate(bite):
            phrase(s, "lead", "lead", start + i * 2, line, snarl, legato=0.95)
    for i, line in enumerate(bite[:2]):
        phrase(s, "lead", "lead", 8 + i * 4 + 2, line, snarl, 0.8, 0, 0.95)
    for bar in (15, 27, 39):
        s.add("bed", "riser", s.t(bar), riser(s.dur(4), 70 + bar))
    s.add("drums", "boom", s.t(28), boom(33, 1.8))

    for name, db_ in (("bass", -18), ("sub", -19), ("drone", -29), ("riser", -28)):
        s.level("bed", name, db_)
    for name, db_ in (("kick", -13.5), ("snare", -16), ("clap", -24), ("ghost", -28), ("hat", -33.5),
                      ("metal", -27), ("crash", -30), ("toms", -20), ("boom", -19)):
        s.level("drums", name, db_)
    s.level("lead", "stab", -23)
    s.level("lead", "lead", -21)
    s.saturate("bed", "bass", 1.8)
    s.eq("bed", "bass", "lp", 6500)
    s.pump("bed", "bass", 0.5, 0.14)
    s.pump("bed", "sub", 0.45, 0.12)
    s.pump("bed", "drone", 0.8, 0.22)
    s.saturate("drums", "snare", 2.0)
    s.reverb("drums", "snare", 1.4, 0.4, gate=0.3)
    s.reverb("drums", "metal", 1.8, 0.35)
    s.reverb("lead", "stab", 1.5, 0.3)
    s.delay("lead", "stab", 0.75, 0.3, 0.2)
    s.delay("lead", "lead", 0.5, 0.35, 0.22)
    s.reverb("lead", "lead", 1.7, 0.25)
    return s


def pursuit():
    """Night Division: fast, tight drum and bass in G minor that keeps tightening."""
    s = Song(174, 48, ["bed", "drums", "lead"])
    gm, eb, d = (31, notes("G4 A#4 D5")), (39, notes("G4 A#4 D#5")), (38, notes("F#4 A4 D5"))
    cm, ab = (36, notes("G4 C5 D#5")), (32, notes("G#4 C5 D#5"))
    a = [gm, gm, gm, gm, eb, eb, d, d]
    b = [cm, cm, gm, gm, ab, ab, d, d]
    order = a + a + b + a + b + a
    for bar, (root, ch) in enumerate(order):
        lull = 32 <= bar < 36
        r = root if root >= 31 else root + 12
        wobble = (2, 2, 3, 4)[bar % 4]
        if not lull:
            for b0, dur, up in ((0, 1.0, 0), (1.0, 0.5, 0), (1.5, 1.0, 12), (2.5, 0.5, 1 if bar % 4 == 3 else 0),
                                (3.0, 1.0, 0)):
                s.add("bed", "neuro", s.t(bar, b0), reese(r + 12 + up, s.dur(dur) * 0.95, 750, 0.8, 174 / 60 * wobble / 2,
                                                          3.8, 0.3, 3.2))
                s.add("bed", "sub", s.t(bar, b0), sub(r + up if up != 12 else r, s.dur(dur)))
        else:
            s.add("bed", "sub", s.t(bar), sub(r, s.dur(4)))
        if bar % 4 == 0:
            s.add("bed", "dread", s.t(bar), choir([r + 36, r + 37], s.dur(16), 2.5, 1.0))
            s.add("bed", "drone", s.t(bar), pad([r + 12, r + 19, r + 24], s.dur(16) + 0.3, 700, 1.5, 0.8, spread=0.25))

        if lull:
            drum(s, "drums", "hat", bar, [i * 0.25 for i in range(16)], hat(0.0, 66), 0.5)
            kicks(s, "drums", bar, [0, 1, 2, 3], kick(0.5, 0.2))
            if bar == 35:
                drum(s, "drums", "snare", bar, [2 + i * 0.25 for i in range(8)], snare(230, 0.09))
        else:
            dnb_bar(s, bar, (0, 2, 1, 2)[bar % 4])
            if bar % 2:
                drum(s, "drums", "ghost", bar, [0.75], snare(250, 0.04))
        if bar % 8 == 0:
            s.add("drums", "crash", s.t(bar), crash(45 + bar))
        if bar % 8 == 7:
            fill(s, "drums", bar, 3.0, 0.25, (47, 45, 43, 40))

        # ostinato strings, accented in threes against the bar
        for i in range(16):
            tone = ch[(0, 0, 1, 0, 2, 0, 1, 0)[i % 8]]
            s.add("lead", "strings", s.t(bar, i * 0.25),
                  pluck(tone, s.dur(0.22), 1600, 2600, 0.09, 0.35 if i % 2 else -0.35),
                  1.0 if i % 3 == 0 else 0.55)
        if bar % 8 == 4 or (bar % 2 == 0 and 16 <= bar < 24):
            s.add("lead", "stab", s.t(bar), stab([n - 12 for n in ch], s.dur(0.75), 400, 3800, 0.2))
            s.add("lead", "stab", s.t(bar, 0.75), stab([n - 11 for n in ch], s.dur(0.25), 400, 3800, 0.08))
    chase = ("G5:2 D5:2 | G5:1 A5:1 A#5:2", "A5:2 F#5:2 | D5:4")
    cry = lambda m, dur, gl: lead(m, dur, gl, cutoff=4600, vib=0.022, sq=0.45)
    for start in (8, 24, 40):
        for i, line in enumerate(("G5:3 D#5:1 | D5:2 A#4:2", "D#5:3 G5:1 | A#5:4")):
            phrase(s, "lead", "lead", start + i * 2, line, cry)
        for i, line in enumerate(chase):
            phrase(s, "lead", "lead", start + 4 + i * 2, line, cry)
    for bar in (7, 15, 23, 35, 47):
        s.add("bed", "riser", s.t(bar), riser(s.dur(4), 90 + bar))
    for bar in (0, 36):
        s.add("drums", "boom", s.t(bar), boom(36, 1.8))

    for name, db_ in (("neuro", -19), ("sub", -19), ("dread", -30), ("drone", -28), ("riser", -30)):
        s.level("bed", name, db_)
    for name, db_ in (("kick", -13.5), ("snare", -15), ("ghost", -28), ("hat", -30), ("crash", -29),
                      ("toms", -20), ("boom", -18)):
        s.level("drums", name, db_)
    s.level("lead", "strings", -24)
    s.level("lead", "stab", -23)
    s.level("lead", "lead", -22)
    s.saturate("bed", "neuro", 1.5)
    s.eq("bed", "neuro", "lp", 7000)
    s.pump("bed", "neuro", 0.6, 0.11)
    s.pump("bed", "sub", 0.45, 0.1)
    s.pump("bed", "drone", 0.7, 0.16)
    s.reverb("bed", "dread", 3.0, 0.6)
    s.reverb("drums", "snare", 0.9, 0.3, gate=0.2)
    s.reverb("lead", "strings", 1.2, 0.3)
    s.reverb("lead", "stab", 2.0, 0.4)
    s.delay("lead", "lead", 0.75, 0.4, 0.3)
    s.reverb("lead", "lead", 2.0, 0.35)
    return s


def boss():
    """The Pale Car: the theme as a music box over an industrial machine in B minor."""
    s = Song(150, 56, ["bed", "drums", "lead"])
    bm, g = (35, notes("B3 D4 F#4")), (31, notes("B3 D4 G4"))
    em, fs = (40, notes("B3 E4 G4")), (30, notes("A#3 C#4 F#4"))
    order = [bm, bm, g, g, em, em, fs, fs] * 7
    for bar, (root, ch) in enumerate(order):
        ghost = bar < 8 or 32 <= bar < 40
        double = 24 <= bar < 32 or bar >= 48
        r = root if root >= 31 else root + 12
        if bar % 2 == 0:
            s.add("bed", "choir", s.t(bar), choir([n + 12 for n in ch], s.dur(8) + 0.4, 0.5, 0.6))
            s.add("bed", "drone", s.t(bar), pad([r + 12, r + 19], s.dur(8) + 0.2, 600, 0.4, 0.4, spread=0.3))
        if ghost:
            s.add("bed", "sub", s.t(bar), sub(r, s.dur(4)), 0.7)
            drum(s, "drums", "tick", bar, [0, 1, 2, 3], clank(2100, 11, 0.02, 0.4))
            kicks(s, "drums", bar, [0, 0.5], kick(0.2, 0.35), 0.8, key=False)
        else:
            for i in range(8):
                up = 12 if i in (3, 7) else 1 if (i == 6 and bar % 4 == 3) else 0
                s.add("drums", "pulse", s.t(bar, i * 0.5), reese(r + 12 + up, s.dur(0.42), 1000 + 140 * (bar % 8), 0.3, 5,
                                                                 4.0, 0.2, 2.0), 1.0 if i % 2 == 0 else 0.75)
                s.add("drums", "sub", s.t(bar, i * 0.5), sub(r, s.dur(0.45)), 0.9)
            if double:
                dnb_bar(s, bar, (0, 2)[bar % 2], ghosts=True)
            else:
                kicks(s, "drums", bar, [0, 0.75, 2.5] if bar % 2 == 0 else [0, 1.5, 1.75, 3.5],
                      kick(1.0, 0.34, dirt=2.6))
                drum(s, "drums", "snare", bar, [2], snare(150, 0.28))
                drum(s, "drums", "clap", bar, [2], clap(19))
                for i in range(16):
                    drum(s, "drums", "hat", bar, [i * 0.25], hat(0.0, 100 + i % 3, 0.4 if i % 2 else -0.4),
                         (0.9, 0.25, 0.5, 0.25)[i % 4])
                drum(s, "drums", "metal", bar, [1.0], clank(230, 12, 0.22, -0.4))
                drum(s, "drums", "metal", bar, [3.0], clank(330, 13, 0.14, 0.4))
            if bar % 8 == 0:
                s.add("drums", "crash", s.t(bar), crash(55 + bar))
            if bar % 8 == 7:
                fill(s, "drums", bar, 2.0, 0.25, (47, 43, 40, 35))

    # Wick's theme, transposed and played with no expression at all.
    box = ("F#4:1.5 B4:.5 C#5:1 D5:1 | C#5:2.5 B4:.5 A4:1",
           "B4:1.5 A4:.5 F#4:2 | D4:1 E4:1 F#4:2",
           "G4:1.5 B4:.5 D5:1 E5:1 | D5:2 B4:2",
           "C#5:3 B4:1 | A#4:4")
    music_box = lambda m, d, gl: bell(m + 12, d + 1.0)
    for start in (0, 16, 32, 48):
        for i, line in enumerate(box):
            phrase(s, "bed", "box", start + i * 2, line, music_box)
    cold = lambda m, d, gl: lead(m, d, gl, cutoff=5200, vib=0.004, sq=0.65)
    for start, up in ((16, 0), (40, 12), (48, 0)):
        for i, line in enumerate(box):
            phrase(s, "lead", "lead", start + i * 2, line, cold, transpose=up if up == 0 or i < 2 else 0)
    for bar in range(8, 56):
        if 32 <= bar < 40:
            continue
        root, ch = order[bar]
        if bar % 2 == 0:
            s.add("lead", "stab", s.t(bar), stab([n - 12 for n in ch] + [ch[0]], s.dur(0.5), 300, 4200, 0.16))
        else:
            s.add("lead", "stab", s.t(bar, 2.75), stab([n - 12 for n in ch], s.dur(0.3), 300, 4200, 0.07))
        if 24 <= bar < 32 or bar >= 40:
            for i in range(16):
                s.add("lead", "arp", s.t(bar, i * 0.25), pluck(ch[i % 3] + 12 + (12 if i % 6 == 5 else 0), s.dur(0.25),
                                                                900, 4000, 0.035, 0.6 if i % 2 else -0.6))
    for bar in (7, 23, 39, 47, 55):
        s.add("bed", "riser", s.t(bar), riser(s.dur(4), 120 + bar))
    for bar in (8, 24, 40, 48):
        s.add("drums", "boom", s.t(bar), boom(31, 2.2))

    for name, db_ in (("choir", -24), ("drone", -27), ("sub", -19), ("box", -25), ("riser", -29)):
        s.level("bed", name, db_)
    for name, db_ in (("kick", -13.5), ("snare", -15), ("clap", -23), ("ghost", -28), ("hat", -32), ("tick", -34),
                      ("metal", -25), ("crash", -29), ("toms", -20), ("boom", -17), ("pulse", -19), ("sub", -19)):
        s.level("drums", name, db_)
    s.level("lead", "lead", -21)
    s.level("lead", "stab", -23)
    s.level("lead", "arp", -29)
    s.saturate("drums", "pulse", 1.6)
    s.eq("drums", "pulse", "lp", 6000)
    s.pump("drums", "pulse", 0.65, 0.18)
    s.pump("drums", "sub", 0.5, 0.15)
    s.pump("bed", "choir", 0.35, 0.2)
    s.pump("bed", "drone", 0.6, 0.2)
    s.reverb("bed", "choir", 3.5, 0.55)
    s.reverb("bed", "box", 3.0, 0.6)
    s.delay("bed", "box", 1.5, 0.4, 0.3)
    s.saturate("drums", "snare", 1.8)
    s.reverb("drums", "snare", 2.0, 0.55, gate=0.45)
    s.reverb("drums", "metal", 2.2, 0.4)
    s.delay("lead", "lead", 0.75, 0.3, 0.22)
    s.reverb("lead", "lead", 2.2, 0.3)
    s.reverb("lead", "stab", 2.0, 0.35)
    s.delay("lead", "arp", 0.75, 0.4, 0.3)
    return s


PIECES = {
    "title": title,
    "cruise_a": cruise_a,
    "cruise_b": cruise_b,
    "race_a": race_a,
    "race_b": race_b,
    "pursuit": pursuit,
    "boss": boss,
}
