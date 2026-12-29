"""One soft, continuous background sound: slow warm chords, with no effects tied to the picture. python3 audio.py out.wav"""
import sys, wave
import numpy as np
SR, DUR = 48000, 30; N = SR * DUR; t = np.arange(N) / SR; rng = np.random.default_rng(5)
CHORDS = [  # Cmaj9, Am9, Fmaj9, G6, Cmaj9: they share notes, so each melts into the next
    [130.81, 196.00, 246.94, 293.66, 329.63], [110.00, 196.00, 246.94, 261.63, 329.63], [87.31, 174.61, 220.00, 261.63, 329.63],
    [98.00, 196.00, 246.94, 293.66, 329.63], [130.81, 196.00, 246.94, 293.66, 392.00]]
STEP, FADE = 6.0, 2.6
out = np.zeros((N, 2))
for i, chord in enumerate(CHORDS):
    a, b = i * STEP, (i + 1) * STEP
    up = np.clip((t - a + FADE / 2) / FADE, 0, 1) if i else np.ones(N)
    down = np.clip((b + FADE / 2 - t) / FADE, 0, 1) if i < len(CHORDS) - 1 else np.ones(N)
    env = np.sin(np.pi / 2 * up) * np.sin(np.pi / 2 * down)
    for k, hz in enumerate(chord):
        for side in (0, 1):
            for cents in (-5, 4):  # two slightly detuned voices a side, for width
                f = hz * 2 ** ((cents + side * 2) / 1200); ph = rng.uniform(0, 2 * np.pi)
                swell = 1 + .16 * np.sin(2 * np.pi * (.07 + .013 * k) * t + ph)
                for h, g in ((1, 1), (2, .30), (3, .10), (4, .03)):  # few overtones keep it warm
                    out[:, side] += env * swell * g * np.sin(2 * np.pi * f * h * t + ph * h) / (1 + .25 * k)
out *= np.interp(t, [0, 1.5, 27, 30], [0, 1, 1, 0])[:, None] ** 1.5
out *= 10 ** (-12 / 20) / abs(out).max()
with wave.open(sys.argv[1], 'wb') as w:
    w.setparams((2, 2, SR, N, 'NONE', '')); w.writeframes((out * 32767).astype('<i2').tobytes())
