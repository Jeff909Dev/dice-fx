// Where the page's time comes from (shared/contract.ts § Transport, § The spectrogram). Every path
// plays the plugin's latency after its input, and a host's delay compensation lines that up with
// the song, so what the user hears now is the delayed timeline. The transport tick and each spectrum
// frame say where that timeline is, so the grid's playing step, the picture's write head and the
// sound fall on the same step.

#include "Audio.h"
#include "Test.h"

#include "../src/bridge/Contract.h"

using namespace dfxtest;

namespace
{
    constexpr double kRate = 48000;
    constexpr int kBlock = 512;
    /** Half the analysis window: 4096 samples at 48 kHz. */
    constexpr long kHalfWindow = 2048;

    /** A song that plays, jumps back (a loop) at a block's edge, then stops. */
    Timeline song()
    {
        auto t = Timeline::at (124);
        t.jump (192 * kBlock, 8.0).stop (384 * kBlock);
        return t;
    }

    /** Where the delayed timeline is at input sample `i`: silence and ppq 0 before the plugin started. */
    double ppqAt (const Timeline& t, long i) { return i < 0 ? 0.0 : t.ppq (i); }
    bool playingAt (const Timeline& t, long i) { return i >= 0 && t.playing (i); }
}

TEST_CASE ("transport: the tick the page gets is what plays now: the delayed timeline's ppq and play state at the block's start, through a loop jump and a stop")
{
    Plugin p;
    p.prepare (kRate, kBlock);
    const long latency = p.latency();
    const auto t = song();
    int checked = 0;
    p.play (noise (480 * kBlock, 0.1), kBlock, t, [&] (long at) {
        if (at == 0 || at % (8 * kBlock) != 0)
            return;
        const long heard = at - kBlock - latency;   // the last block's first sample, on the delayed timeline
        const auto& transport = p->state().transport;
        CHECK_NEAR (transport.ppq.load(), ppqAt (t, heard), 1e-9);
        CHECK_EQ (transport.playing.load(), playingAt (t, heard));
        CHECK_NEAR (transport.bpm.load(), 124.0, 1e-12);
        CHECK (transport.fromHost.load());
        ++checked;
    });
    CHECK_EQ (checked, 59);
}

TEST_CASE ("transport: without a host the tick is the internal clock as it plays out: ppq 0 and stopped for the latency after Play, then the clock less the latency")
{
    Plugin p;
    p.prepare (kRate, kBlock);
    p->state().apply (dfx::cmd::TransportSetBpm { 124 });
    p->state().apply (dfx::cmd::TransportSetPlaying { true });
    const long latency = p.latency();
    const double beatsPerSample = 124.0 / (60.0 * kRate);
    juce::AudioBuffer<float> buffer (2, kBlock);
    juce::MidiBuffer midi;
    for (long at = 0; at < 64 * kBlock; at += kBlock)
    {
        buffer.clear();
        p->processBlock (buffer, midi);
        const long heard = at - latency;
        CHECK_NEAR (p->state().transport.ppq.load(), heard < 0 ? 0.0 : (double) heard * beatsPerSample, 1e-9);
        CHECK_EQ (p->state().transport.playing.load(), heard >= 0);
        CHECK (! p->state().transport.fromHost.load());
    }
}

TEST_CASE ("spectrum: each frame carries the ppq its output window's centre played at, half a window behind the delayed timeline's newest sample, through a loop jump and a stop")
{
    Plugin p;
    p.prepare (kRate, kBlock);
    const long latency = p.latency();
    const auto t = song();
    int checked = 0;
    p.play (noise (480 * kBlock, 0.1), kBlock, t, [&] (long at) {
        if (at == 0 || at % (8 * kBlock) != 0)
            return;
        const auto frame = p->takeFrame();
        const double want = ppqAt (t, at - kHalfWindow - latency);
        CHECK (frame.ppq.has_value());
        CHECK_NEAR (frame.ppq.value_or (-1), want, 1e-9);
        const auto sent = dfx::bridge::toVar (frame);
        CHECK (sent.hasProperty ("ppq"));
        CHECK_NEAR ((double) sent["ppq"], want, 1e-9);
        ++checked;
    });
    CHECK_EQ (checked, 59);
}

TEST_CASE ("spectrum: a frame before anything played says no ppq, and the page places it by its clock")
{
    Plugin p;
    p.prepare (kRate, kBlock);
    const auto frame = p->takeFrame();
    CHECK (! frame.ppq.has_value());
    CHECK (! dfx::bridge::toVar (frame).hasProperty ("ppq"));
}
