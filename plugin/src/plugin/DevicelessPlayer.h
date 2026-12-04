#pragma once

#include <juce_audio_processors/juce_audio_processors.h>

#include <atomic>
#include <functional>
#include <thread>

/** For the Standalone's DICEFX_STEPS hook (StepsHook.h): those runs name no audio device, so the
    app opens none and the user's interface is left alone. This plays the processor as a device would:
    prepareToPlay at kRate and kBlock, then processBlock on a thread of its own in real time, so the
    internal clock moves and DEMO reaches the spectrogram. */
class DevicelessPlayer
{
public:
    static constexpr double kRate = 48000;
    static constexpr int kBlock = 512;

    explicit DevicelessPlayer (juce::AudioProcessor&);
    /** Stops a play first: the processor outlives its player. */
    ~DevicelessPlayer();

    /** Prepares the processor and plays `seconds` of blocks, then calls `done` on the player's
        thread. False, and nothing changes, while a play runs. */
    bool start (double seconds, std::function<void()> done);
    /** Ends a play early and waits for its thread, which still calls its `done`. */
    void stop();
    bool playing() const { return running.load(); }

private:
    juce::AudioProcessor& processor;
    std::thread thread;
    std::atomic<bool> running { false }, stopping { false };

    JUCE_DECLARE_NON_COPYABLE (DevicelessPlayer)
};
