// DEMO (shared/contract.ts § Transport): the Standalone's input, a drum and bass loop synthesized
// from the transport's position, so it plays in time at the internal clock's tempo, the same in
// any block, silent when the clock stops; and the processor plays it when it has no input.

#include "../src/audio/Demo.h"
#include "Audio.h"
#include "Test.h"

using namespace dfxtest;

namespace
{
    constexpr double kRate = 48000;

    Stereo render (double bpm, double fromPpq, long n, int block, bool playing = true)
    {
        dfx::Demo demo;
        demo.prepare (kRate);
        Stereo s ((size_t) n);
        const double beatsPerSample = bpm / (60.0 * kRate);
        for (long at = 0; at < n; at += block)
        {
            const int m = (int) std::min<long> (block, n - at);
            demo.render (s.l.data() + at, s.r.data() + at, m, fromPpq + (playing ? (double) at * beatsPerSample : 0.0), beatsPerSample, playing);
        }
        return s;
    }
}

TEST_CASE ("demo: a drum and bass loop on the beat at the clock's tempo, a kick on every beat (its first 50 ms the beat's loudest), peaks under 0 dBFS, two bars that repeat")
{
    for (const double bpm : { 124.0, 128.0 })
    {
        const double spb = 60.0 / bpm * kRate;
        const auto bars = render (bpm, 0, (long) (16 * spb) + 1, 512);
        double peak = 0;
        for (size_t i = 0; i < bars.size(); ++i)
            peak = std::max ({ peak, (double) std::abs (bars.l[i]), (double) std::abs (bars.r[i]) });
        CHECK (peak < 0.95);
        CHECK (rmsDb (bars.l, 0, (long) bars.size()) > -24);
        // The kick: each beat's loudest 50 ms are its first.
        for (int beat = 0; beat < 16; ++beat)
        {
            const auto from = (long) std::ceil (beat * spb);
            const double first = rmsDb (bars.l, from, from + 2400);
            double later = -400;
            for (long w = 1; w < (long) (spb / 2400); ++w)
                later = std::max (later, rmsDb (bars.l, from + w * 2400, from + (w + 1) * 2400));
            CHECK (first > later);
        }
    }
    // Bars 3 and 4 are bars 1 and 2 again (at 120 BPM, where two bars are a whole number of samples).
    const auto bars = render (120, 0, 4 * 96000, 512), again = render (120, 8, 2 * 96000, 512);
    CHECK (maxDiffDb (bars, again, 2 * 96000, 0, 2 * 96000) < -100);
}

TEST_CASE ("demo: the same in blocks of 1 and 512, and silent while the clock is stopped")
{
    const auto big = render (124, 0, 96000, 512), one = render (124, 0, 96000, 1);
    CHECK (maxDiffDb (one, big, 0, 0, 96000) < -120);
    const auto stopped = render (124, 0, 48000, 512, false);
    CHECK (rmsDb (stopped.l, 0, 48000) < -300);
}

TEST_CASE ("demo: a processor with no input plays DEMO on the internal clock while it plays, through the effect")
{
    Plugin p;
    auto layout = p->getBusesLayout();
    layout.inputBuses.getReference (0) = juce::AudioChannelSet::disabled();
    CHECK (p->setBusesLayout (layout));
    p.prepare (kRate);
    p->state().apply (dfx::cmd::TransportSetBpm { 124 });
    const auto quiet = p.playWithoutHost (silence (48000), 512);
    CHECK (rmsDb (quiet.l, 0, 48000) < -300);   // stopped: nothing
    p->state().apply (dfx::cmd::TransportSetPlaying { true });
    const auto played = p.playWithoutHost (silence (96000), 512);
    const auto want = render (124, 0, 96000 - p.latency(), 512);
    CHECK (maxDiffDb (played, want, p.latency(), 0, 96000 - p.latency()) < -100);   // INIT: the demo itself
}
