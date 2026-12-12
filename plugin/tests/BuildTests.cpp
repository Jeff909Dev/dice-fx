#include "Audio.h"
#include "Test.h"

using namespace dfxtest;

TEST_CASE ("BUILD UPS: at rest overrides both base modes bit for bit at the reported latency")
{
    const auto in = noise (32768, 0.6);
    for (int base : { 0, 1 })
    {
        Plugin p;
        dfx::StepFx grid;
        grid.row (dfx::StepKind::gate).steps = 0xffff;
        p.grid (grid).set ("mode", base).set ("drive.amount", 1).set ("build.on", 1).prepare (44100);
        const auto out = p.play (in, 333, Timeline::at (120, 44100));
        CHECK_EQ (maxDiffDb (out, in, p.latency(), 0, (long) in.size() - p.latency()), -400.0);
    }
}

TEST_CASE ("BUILD UPS: automation fades over 10 ms into the delayed dry and back to the gate")
{
    Plugin p;
    dfx::StepFx grid;
    grid.row (dfx::StepKind::gate).steps = 0xffff;
    p.grid (grid).set ("mode", 1).prepare();
    Stereo in (30000);
    std::fill (in.l.begin(), in.l.end(), 1);
    const auto out = p.play (in, 512, Timeline::at (120), [&] (long at) {
        if (at == 8192 || at == 16384) p.set ("build.on", at == 8192);
    });
    const auto start = (size_t) p.latency() + 8192;
    CHECK_NEAR (out.l[start - 1], 0, 1e-6);
    CHECK_NEAR (out.l[start + 239], 0.5, 1e-5);
    CHECK_EQ (out.l[start + 500], 1.0f);
    CHECK_NEAR (out.l[start + 8192 + 239], 0.5, 1e-5);
    CHECK_NEAR (out.l[start + 8192 + 500], 0, 1e-6);
}

TEST_CASE ("BUILD UPS: the TPT high-pass crosses unity at both macro cutoffs (k = 1)")
{
    // Null the deterministic noise. Measure the impulse before the first reverb reflection.
    for (double b : { 0.35, 0.5 })
    {
        auto play = [b] (float impulse) {
            Plugin p;
            p.set ("build.on", 1).set ("build.amount", b).prepare();
            Stereo in (8000);
            in.l[0] = impulse;
            return p.play (in, 127, Timeline::at (120));
        };
        const auto wet = play (1), noiseOnly = play (0);
        const double fc = 20 * std::pow (100, b);
        auto response = [&] (double hz) {
            std::complex<double> sum {};
            for (size_t i = 0; i < 1100; ++i)
                sum += (double) (wet.l[5760 + i] - noiseOnly.l[5760 + i]) * std::polar (1.0, -2 * kPi * hz * (double) i / 48000);
            return std::abs (sum);
        };
        CHECK_NEAR (response (fc), 1.0, 0.003);
        CHECK_NEAR (response (fc / 2), 1 / std::sqrt (13.0), 0.003);
    }
}

TEST_CASE ("BUILD UPS: full noise is -12 dBFS before the return, with no sound before latency")
{
    Plugin p;
    p.set ("build.on", 1).set ("build.amount", 1).prepare();
    const auto out = p.play (silence (24000), 512, Timeline::at (120));
    CHECK_EQ (rmsDb (out.l, 0, p.latency()), -400.0);
    CHECK_NEAR (rmsDb (out.l, p.latency(), p.latency() + 1100), -12.0, 1.0);
}

TEST_CASE ("BUILD UPS: at .9 the gate switches every 3000 samples and follows a ppq jump")
{
    // Compare against a copy with the clock moved into the opposite half. The first
    // different sample is the edge, including the first sample after a locate.
    const auto in = sine (50000, 3100, 0.6);
    auto play = [&] (Timeline t) {
        Plugin p;
        p.set ("build.on", 1).set ("build.amount", 0.9).prepare();
        return p.play (in, 100, t);
    };
    const auto regular = play (Timeline::at (120));
    for (int at : { 24000, 27000, 30000, 33000, 34000 })
    {
        const auto jumped = play (Timeline::at (120).jump (at, at % 6000 == 0 ? 0.18 : 0.04));
        const int edge = at + 5760;
        CHECK_EQ (maxDiffDb (regular, jumped, 0, 0, edge), -400.0);
        CHECK (maxDiffDb (regular, jumped, 0, edge, edge + 1) > -110);
    }
}

TEST_CASE ("BUILD UPS: PITCH UP wakes at +12 st and ignores SINGLE pitch")
{
    Plugin p;
    p.set ("build.on", 1).set ("pitch.amount", -5).set ("build.lever1.type", 5).prepare();
    const auto in = sine (100000, 440, 0.4);
    const auto out = p.play (in, 512, Timeline::at (120), [&] (long at) {
        if (at == 8192) p.set ("build.lever1.on", 1);
    });
    CHECK_EQ (maxDiffDb (out, in, p.latency(), 0, 8192), -400.0);
    CHECK_NEAR (peakHz (powerSpectrum (out.l, 60000, 15), 48000), 880, 4);
}

TEST_CASE ("BUILD UPS: SPIRAL starts at a quarter beat, halves every beat and rings on release")
{
    Plugin p;
    p.set ("build.on", 1).set ("build.lever3.on", 1).prepare();
    Stereo in (102000);
    for (size_t i = 0; i < 4; ++i)
        in.l[24000 * i + 2000] = 1;
    const auto out = p.play (in, 100, Timeline::at (120), [&] (long at) {
        if (at == 74100) p.set ("build.lever3.on", 0);
    });
    for (size_t i = 0; i < 4; ++i)
        CHECK_NEAR (out.l[5760 + 24000 * i + 2000 + (6000 >> i)], 1, 0.01);
}
