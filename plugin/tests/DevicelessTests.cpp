// DevicelessPlayer: the audio device the Standalone's DICEFX_STEPS runs never open (they name none,
// so the user's audio interface is left alone). It plays the real processor as a device would, in real
// time on a thread of its own, so the page sees the internal clock move and DEMO's spectrogram.

#include "../src/plugin/DevicelessPlayer.h"
#include "Test.h"

#include "../src/plugin/PluginProcessor.h"

#include <atomic>
#include <chrono>
#include <thread>

using namespace dfxtest;

namespace
{
    using Clock = std::chrono::steady_clock;

    double secondsSince (Clock::time_point start)
    {
        return std::chrono::duration<double> (Clock::now() - start).count();
    }

    /** The Standalone's processor: no input bus, so it plays DEMO, on its internal clock at `bpm`, playing. */
    std::unique_ptr<DiceFxProcessor> standaloneProcessor (double bpm)
    {
        auto p = std::make_unique<DiceFxProcessor>();
        auto layout = p->getBusesLayout();
        layout.inputBuses.getReference (0) = juce::AudioChannelSet::disabled();
        p->setBusesLayout (layout);
        p->state().apply (dfx::cmd::TransportSetBpm { bpm });
        p->state().apply (dfx::cmd::TransportSetPlaying { true });
        return p;
    }

    bool waitFor (const std::atomic<int>& count, int want, double seconds)
    {
        for (const auto start = Clock::now(); secondsSince (start) < seconds; std::this_thread::sleep_for (std::chrono::milliseconds (5)))
            if (count.load() >= want)
                return true;
        return count.load() >= want;
    }
}

TEST_CASE ("deviceless: plays the processor in real time on a thread of its own, prepared as a device at 48 kHz and 512 samples, and calls done after the last block")
{
    auto p = standaloneProcessor (124);
    DevicelessPlayer player (*p);
    std::atomic<int> done { 0 };
    std::atomic<bool> onItsThread { false };
    const auto caller = std::this_thread::get_id();
    const auto start = Clock::now();
    CHECK (player.start (0.25, [&] { onItsThread = std::this_thread::get_id() != caller; ++done; }));
    CHECK (player.playing());
    CHECK (! player.start (0.25, [&] { ++done; }));   // one play at a time
    CHECK (waitFor (done, 1, 3.0));
    const double took = secondsSince (start);
    CHECK (took >= 0.24);   // real time, not as fast as it can
    CHECK (took < 1.5);
    CHECK_EQ (done.load(), 1);
    CHECK (onItsThread.load());
    CHECK (! player.playing());

    CHECK_EQ (p->getSampleRate(), DevicelessPlayer::kRate);
    CHECK_EQ (p->getBlockSize(), DevicelessPlayer::kBlock);
    // The internal clock moved one block at a time: the transport holds the last block's start as
    // it plays out, the latency later (TransportTests.cpp).
    const int blocks = (int) std::ceil (0.25 * DevicelessPlayer::kRate / DevicelessPlayer::kBlock);
    CHECK_NEAR (p->state().transport.ppq.load(),
                ((blocks - 1) * DevicelessPlayer::kBlock - p->getLatencySamples()) * 124.0 / (60.0 * DevicelessPlayer::kRate), 1e-9);
    CHECK (p->state().transport.playing.load());
    // DEMO went through the spectrogram's input, as the page will draw it.
    CHECK (p->takeFrame().input.rms > 0);
}

TEST_CASE ("deviceless: stop ends a play at once and waits for its thread, done still called once; a stopped player plays again")
{
    auto p = standaloneProcessor (124);
    DevicelessPlayer player (*p);
    std::atomic<int> done { 0 };
    CHECK (player.start (30, [&] { ++done; }));
    std::this_thread::sleep_for (std::chrono::milliseconds (50));
    const auto start = Clock::now();
    player.stop();
    CHECK (secondsSince (start) < 0.5);
    CHECK_EQ (done.load(), 1);
    CHECK (! player.playing());
    player.stop();   // nothing playing: nothing happens
    CHECK_EQ (done.load(), 1);

    CHECK (player.start (0.05, [&] { ++done; }));
    CHECK (waitFor (done, 2, 2.0));

    // Gone while it plays, as the editor that owns it closes: the thread ends with it.
    std::atomic<int> late { 0 };
    const auto gone = Clock::now();
    {
        DevicelessPlayer brief (*p);
        CHECK (brief.start (30, [&] { ++late; }));
        std::this_thread::sleep_for (std::chrono::milliseconds (20));
    }
    CHECK (secondsSince (gone) < 0.5);
    CHECK_EQ (late.load(), 1);
}
