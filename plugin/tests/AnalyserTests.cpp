// The spectrogram's analysis (shared/contract.ts § The spectrogram): a full-scale sine inside one
// band reads 0 dB there and the floor far from it, silence reads the floor, and the waveform column
// is the min, max and RMS of what was pushed since the last take.

#include "Test.h"

#include "../src/audio/Analyser.h"

using namespace dfx;

namespace
{
    void pushSine (Analyser& a, double rate, double hz, double amplitude, int samples)
    {
        std::vector<float> x ((size_t) samples);
        for (int i = 0; i < samples; ++i)
            x[(size_t) i] = (float) (amplitude * std::sin (2.0 * juce::MathConstants<double>::pi * hz * i / rate));
        for (int i = 0; i < samples; i += 512)
            a.push (x.data() + i, x.data() + i, std::min (512, samples - i));
    }

    int bandOf (double hz)
    {
        const auto edges = spectrum::bandEdges();
        for (int k = 0; k < spectrum::kBands; ++k)
            if (hz >= edges[(size_t) k] && hz < edges[(size_t) k + 1])
                return k;
        return -1;
    }
}

TEST_CASE ("analyser: a full-scale 1 kHz sine reads 0 dB in its band and the floor three octaves away, at 44.1, 48 and 96 kHz")
{
    for (const double rate : { 44100.0, 48000.0, 96000.0 })
    {
        Analyser a;
        a.prepare (rate);
        pushSine (a, rate, 1000, 1.0, (int) rate);
        const auto side = a.take();
        const int k = bandOf (1000);
        CHECK_NEAR (side.bands[(size_t) k], 0, 1);
        CHECK (side.bands[(size_t) bandOf (125)] <= -80);
        CHECK (side.bands[(size_t) bandOf (8000)] <= -80);
        CHECK_NEAR (side.max, 1.0, 1e-3);
        CHECK_NEAR (side.min, -1.0, 1e-3);
        CHECK_NEAR (side.rms, std::sqrt (0.5), 1e-3);
    }
}

TEST_CASE ("analyser: a sine at -20 dBFS reads -20 dB; silence reads the floor; nothing pushed since the last take is a zero column")
{
    Analyser a;
    a.prepare (48000);
    pushSine (a, 48000, 2000, 0.1, 48000);
    CHECK_NEAR (a.take().bands[(size_t) bandOf (2000)], -20, 1);

    std::vector<float> silence (48000, 0.0f);
    a.push (silence.data(), silence.data(), (int) silence.size());
    const auto quiet = a.take();
    for (const int b : quiet.bands)
        CHECK_EQ (b, spectrum::kFloorDb);
    CHECK_EQ (quiet.rms, 0.0f);

    const auto none = a.take();
    CHECK_EQ (none.min, 0.0f);
    CHECK_EQ (none.max, 0.0f);
    CHECK_EQ (none.rms, 0.0f);
}

TEST_CASE ("analyser: the window is 4096 samples at 44.1 and 48 kHz, 8192 at 96 and 16384 at 192")
{
    CHECK_EQ (1 << spectrum::fftOrder (44100), 4096);
    CHECK_EQ (1 << spectrum::fftOrder (48000), 4096);
    CHECK_EQ (1 << spectrum::fftOrder (96000), 8192);
    CHECK_EQ (1 << spectrum::fftOrder (192000), 16384);
}

TEST_CASE ("analyser: the side reads (L - R) / 2 as the bands read the mid: a sine on the left with its inverse on the right reads 0 dB in its band's side and the floor in its mid; on both sides, the floor in its side")
{
    for (const double rate : { 44100.0, 48000.0 })
    {
        const int n = (int) rate, k = bandOf (1000);
        std::vector<float> left ((size_t) n), right ((size_t) n);
        for (int i = 0; i < n; ++i)
        {
            left[(size_t) i] = (float) std::sin (2.0 * juce::MathConstants<double>::pi * 1000 * i / rate);
            right[(size_t) i] = -left[(size_t) i];
        }
        Analyser wide;
        wide.prepare (rate);
        for (int i = 0; i < n; i += 512)
            wide.push (left.data() + i, right.data() + i, std::min (512, n - i));
        const auto s = wide.take();
        CHECK_NEAR (s.side[(size_t) k], 0, 1);
        CHECK (s.side[(size_t) bandOf (8000)] <= -80);
        CHECK_EQ (s.bands[(size_t) k], spectrum::kFloorDb);

        Analyser centred;
        centred.prepare (rate);
        for (int i = 0; i < n; i += 512)
            centred.push (left.data() + i, left.data() + i, std::min (512, n - i));
        const auto c = centred.take();
        CHECK_NEAR (c.bands[(size_t) k], 0, 1);
        for (const int b : c.side)
            CHECK_EQ (b, spectrum::kFloorDb);
    }
}
