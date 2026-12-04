#include "DevicelessPlayer.h"

#include <chrono>
#include <cmath>

DevicelessPlayer::DevicelessPlayer (juce::AudioProcessor& p) : processor (p) {}

DevicelessPlayer::~DevicelessPlayer()
{
    stop();
}

bool DevicelessPlayer::start (double seconds, std::function<void()> onDone)
{
    if (running.exchange (true))
        return false;
    if (thread.joinable())
        thread.join();   // the last play's thread, already past its last block
    stopping = false;
    processor.setRateAndBufferSizeDetails (kRate, kBlock);
    processor.prepareToPlay (kRate, kBlock);
    thread = std::thread ([this, seconds, done = std::move (onDone)]
    {
        juce::AudioBuffer<float> buffer (std::max (2, std::max (processor.getTotalNumInputChannels(), processor.getTotalNumOutputChannels())), kBlock);
        juce::MidiBuffer midi;
        using Clock = std::chrono::steady_clock;
        const auto begin = Clock::now();
        const auto blocks = (long) std::ceil (seconds * kRate / kBlock);
        for (long i = 0; i < blocks && ! stopping.load(); ++i)
        {
            buffer.clear();
            processor.processBlock (buffer, midi);
            // Real time, as a device's callback comes: block i + 1 is due (i + 1) blocks after the start.
            std::this_thread::sleep_until (begin + std::chrono::duration_cast<Clock::duration> (std::chrono::duration<double> ((double) (i + 1) * kBlock / kRate)));
        }
        running = false;
        if (done)
            done();
    });
    return true;
}

void DevicelessPlayer::stop()
{
    stopping = true;
    if (thread.joinable())
        thread.join();
}
