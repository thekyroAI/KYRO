"""A quiet track made from the film's own cues: soft marimba notes on a pentatonic scale, clicks and a low pad."""
import json, sys, wave
import numpy as np
SR, rng = 48000, np.random.default_rng(3); N = SR * 30
SCALE = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25]
mix = np.zeros(N + SR * 2)
def env(n, d): return np.exp(-np.arange(n) / SR / d)
def noise(sec, lo, hi):
    n = int(sec * SR); f = np.fft.rfft(rng.standard_normal(n)); hz = np.fft.rfftfreq(n, 1 / SR); f[(hz < lo) | (hz > hi)] = 0
    x = np.fft.irfft(f, n); return x / abs(x).max()
def note(hz, sec=.7):
    t = np.arange(int(sec * SR)) / SR
    return np.sin(2 * np.pi * hz * t) * env(len(t), .16) + .22 * np.sin(2 * np.pi * hz * 3.93 * t) * env(len(t), .035)
def fade(x):
    a = min(96, len(x)); x[:a] *= np.linspace(0, 1, a); b = min(480, len(x)); x[-b:] *= np.linspace(1, 0, b); return x
def make(kind, step):
    if kind == 'pop': return .30 * note(SCALE[step] * 2)
    if kind == 'soft': return .16 * note(SCALE[step] * 2)
    if kind == 'click': x = noise(.03, 1500, 7000); return .22 * x * env(len(x), .004)
    if kind == 'stamp': x = .5 * noise(.25, 80, 900); return .9 * (x * env(len(x), .02) + note(130.8, .25)[:len(x)] * .6)
    if kind == 'whoosh': x = noise(.4, 300, 3000); return .10 * x * np.hanning(len(x))
for t, kind, step in json.load(open(sys.argv[1])):
    x = fade(make(kind, step)); i = max(0, int(t * SR)); mix[i:i + len(x)] += x
t = np.arange(N) / SR
pad = np.zeros(N)
for k, (root, a) in enumerate([(130.81, 0), (110.0, 8), (146.83, 15), (130.81, 21)]):  # C, Am, D, C
    b = [8, 15, 21, 30][k]; e = np.interp(t, [a - .01, a + 1.2, b - .6, b + .4], [0, 1, 1, 0])
    for m, g in ((1, 1), (1.5, .6), (2, .35)): pad += g * e * np.sin(2 * np.pi * root * m * t)
y = mix[:N] + .03 * pad * np.interp(t, [0, 1, 28, 30], [0, 1, 1, 0])
y *= 10 ** (-6 / 20) / abs(y).max()
with wave.open(sys.argv[2], 'wb') as w:
    w.setparams((2, 2, SR, N, 'NONE', '')); w.writeframes((np.repeat(y[:, None], 2, 1) * 32767).astype('<i2').tobytes())
