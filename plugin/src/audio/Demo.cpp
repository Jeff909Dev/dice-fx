#include "Demo.h"

#include <algorithm>
#include <cmath>
#include <cstdint>

namespace dfx
{

namespace
{
    constexpr double kTwoPi = 6.283185307179586;
    constexpr double kLoopBeats = 8;

    /** White noise in -1..1, the same for the same index: a hash, no state. */
    double noise (std::uint32_t k)
    {
        k ^= k >> 16;
        k *= 0x7feb352du;
        k ^= k >> 15;
        k *= 0x846ca68bu;
        k ^= k >> 16;
        return (double) k / 2147483648.0 - 1.0;
    }

    /** The bass's note on each beat of the two bars: A1 for a bar, then C2 and G1. */
    constexpr double kBassHz[8] { 55.0, 55.0, 55.0, 55.0, 65.406, 65.406, 48.999, 48.999 };
}

void Demo::render (float* left, float* right, int n, double ppq, double beatsPerSample, bool playing) const
{
    if (! playing || beatsPerSample <= 0)
    {
        std::fill (left, left + n, 0.0f);
        std::fill (right, right + n, 0.0f);
        return;
    }
    const double secondsPerBeat = 1.0 / (beatsPerSample * rate);
    for (int i = 0; i < n; ++i)
    {
        // A hair past the position, so a beat that lands on a sample starts on it however the
        // position was summed (the grid's stepAt does the same).
        const double b = ppq + i * beatsPerSample + 1e-9;
        const double pos = b - kLoopBeats * std::floor (b / kLoopBeats);
        const int beat = std::clamp ((int) pos, 0, 7);
        const double inBeat = std::max (0.0, pos - beat - 1e-9), t = inBeat * secondsPerBeat;
        const auto hit = (std::uint32_t) std::lround (t * rate);   // the sample since the beat, robust to rounding

        // Kick on every beat: a sine falling from 155 to 45 Hz.
        const double kick = 0.6 * std::exp (-t / 0.18) * std::sin (kTwoPi * (45.0 * t + 110.0 * 0.035 * (1.0 - std::exp (-t / 0.035))));

        // Clap on 2 and 4: bright noise over a short body.
        double clap = 0;
        if (beat % 2 == 1)
        {
            const double now = noise (hit + 0x1000u), before = noise (hit + 0x0fffu);
            clap = std::exp (-t / 0.06) * (0.12 * now + 0.08 * (now - before)) + 0.1 * std::exp (-t / 0.03) * std::sin (kTwoPi * 180.0 * t);
        }

        // Closed hat on the offbeats: high-passed noise.
        double hat = 0;
        if (inBeat >= 0.5)
        {
            const double th = (inBeat - 0.5) * secondsPerBeat;
            const auto k = (std::uint32_t) std::lround (th * rate);
            hat = 0.06 * std::exp (-th / 0.03) * (noise (k + 0x2000u) - noise (k + 0x1fffu));
        }

        // Bass on each beat's offbeat 16th, and every other beat the 16th after it an octave up.
        double bass = 0;
        const double sixteenths = inBeat * 4.0;
        const int j = std::clamp ((int) sixteenths, 0, 3);
        if (j == 2 || (j == 3 && beat % 2 == 1))
        {
            const double length = secondsPerBeat / 4.0, tb = (sixteenths - j) * length;
            const double phase = kTwoPi * kBassHz[beat] * (j == 3 ? 2.0 : 1.0) * tb;
            const double env = (1.0 - std::exp (-tb / 0.003)) * std::exp (-tb / 0.15) * std::min (1.0, (length - tb) / 0.003);
            bass = 0.18 * env * (std::sin (phase) + std::sin (2.0 * phase) / 2.0 + std::sin (3.0 * phase) / 3.0 + std::sin (4.0 * phase) / 4.0);
        }

        left[i] = (float) (kick + clap + bass + 0.9 * hat);
        right[i] = (float) (kick + clap + bass + hat);
    }
}

} // namespace dfx
