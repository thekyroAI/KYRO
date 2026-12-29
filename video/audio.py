"""Synthesize the UI sound track from the film's own cue list."""
import json, sys, wave
import numpy as np
SR, rng = 48000, np.random.default_rng(7)
N = SR * 30
mix = np.zeros(N + SR)

def noise(ms, decay, lo, hi):
    n = int(SR * ms / 1000)
    f = np.fft.rfft(rng.standard_normal(n)); hz = np.fft.rfftfreq(n, 1 / SR)
    f[(hz < lo) | (hz > hi)] = 0
    x = np.fft.irfft(f, n); x /= abs(x).max()
    return x * np.exp(-np.arange(n) / SR * 1000 / decay)

def tone(ms, decay, hz, drop=0):
    t = np.arange(int(SR * ms / 1000)) / SR
    return np.sin(2 * np.pi * (hz * t - drop * t * t)) * np.exp(-t * 1000 / decay)

def add(*xs):
    out = np.zeros(max(map(len, xs)))
    for x in xs: out[:len(x)] += x
    k = min(48, len(out)); out[:k] *= np.linspace(0, 1, k); out[-200:] *= np.linspace(1, 0, 200)
    return out

MAKE = {
    'key': lambda: .16 * rng.uniform(.7, 1) * add(noise(45, 7, 900, 5200), .5 * tone(45, 9, rng.uniform(210, 260))),
    'akey': lambda: .15 * add(noise(35, 5, 1500, 6500), .4 * tone(35, 7, 300)),
    'enter': lambda: .3 * add(noise(80, 12, 500, 4000), .8 * tone(80, 18, 170)),
    'click': lambda: .3 * add(noise(30, 4, 1800, 8000), .4 * tone(30, 6, 700)),
    'pop': lambda: .32 * add(noise(60, 9, 300, 2500), .8 * tone(70, 16, 330, 900)),
    'soft': lambda: .16 * add(noise(60, 12, 250, 1800), .6 * tone(60, 14, 220)),
    'tick': lambda: .3 * add(noise(30, 4, 1500, 6000), .7 * tone(90, 20, 880)),
    'err': lambda: .42 * add(noise(50, 6, 200, 1500), tone(140, 32, 165)),
    'halt': lambda: .6 * add(noise(60, 8, 150, 1200), tone(260, 60, 110)),
    'slide': lambda: .14 * noise(260, 90, 700, 5000),
    'snap': lambda: .7 * add(noise(90, 9, 300, 6000), tone(200, 42, 140, 120), .4 * tone(90, 14, 520)),
}
for t, kind in json.load(open(sys.argv[1])):
    x, i = MAKE[kind](), int(t * SR); mix[i:i + len(x)] += x
t = np.arange(N) / SR
f = np.fft.rfft(rng.standard_normal(N)); hz = np.fft.rfftfreq(N, 1 / SR)
f *= (hz > 40) * (hz < 1200) / np.maximum(hz, 60)
room = np.fft.irfft(f, N); room *= .006 / room.std()
gate = np.interp(t, [0, .3, 3.9, 3.93, 4.5, 4.8, 29.3, 30], [0, 1, 1, 0, 0, 1, 1, 0])  # silence at HALT
y = mix[:N] + room * gate
y *= 10 ** (-3 / 20) / abs(y).max()
with wave.open(sys.argv[2], 'wb') as w:
    w.setparams((2, 2, SR, N, 'NONE', '')); w.writeframes((np.repeat(y[:, None], 2, 1) * 32767).astype('<i2').tobytes())
