#pragma once

// Test-only pan, delay and reverb reference functions.

#include "Dsp.h"

#include <juce_dsp/juce_dsp.h>

#include <vector>

namespace reference
{

/** AudioEngine::reverbParameters (AudioEngine.cpp). */
inline juce::dsp::Reverb::Parameters reverbParameters()
{
    juce::dsp::Reverb::Parameters p;
    p.roomSize = 0.72f;
    p.damping = 0.45f;
    p.wetLevel = 1.0f;
    p.dryLevel = 0.0f;
    p.width = 1.0f;
    return p;
}

/** The shared reverb as AudioEngine::prepare sets it up. */
inline void prepareReverb (juce::dsp::Reverb& reverb, double sampleRate, int maxBlock)
{
    const juce::dsp::ProcessSpec spec { sampleRate, (juce::uint32) maxBlock, 2 };
    reverb.prepare (spec);
    reverb.setParameters (reverbParameters());
    reverb.reset();
}

/** Voice::render's pan, smoothed by its 20 ms dsp::Smoothed `pan`, on one sample. */
inline void pan (dsp::Smoothed& pan, float& l, float& r)
{
    const float pn = pan.next();
    const float gl = pn > 0 ? std::cos (pn * (float) dsp::kPi * 0.5f) : 1.0f;
    const float gr = pn < 0 ? std::cos (-pn * (float) dsp::kPi * 0.5f) : 1.0f;
    l *= gl;
    r *= gr;
}

/** SINGLE's DELAY at a steady tempo (contract.ts § SINGLE, delay): a ring of exactly `samples`,
    so what it reads before it writes went in that many samples ago. Each sample sends on * amount
    of the input in, and adds on * what it read; what goes back in is 0.9 FEEDBACK of what it read
    through a one-pole low-pass at 4 kHz. `on` fades in from 0 through its 20 ms smoother, as a
    chain that starts does. */
struct Delay
{
    std::vector<float> ring[2];
    int write = 0;
    float send = 0, feedback = 0, damp = 0, low[2] {};
    dsp::Smoothed on;

    void prepare (double sampleRate, int samples, float amount, float fb)
    {
        for (auto& r : ring)
            r.assign ((size_t) samples, 0.0f);
        write = 0;
        send = amount;
        feedback = 0.9f * fb;
        damp = (float) (1.0 - std::exp (-2.0 * dsp::kPi * 4000.0 / sampleRate));
        on.prepare (sampleRate, 0.020);
        on.value = 0;
        on.target = 1;
    }

    void process (float& l, float& r)
    {
        const float o = on.next();
        float* side[] { &l, &r };
        for (int c = 0; c < 2; ++c)
        {
            const float y = ring[c][(size_t) write];
            low[c] += damp * (y - low[c]);
            ring[c][(size_t) write] = o * send * *side[c] + feedback * low[c];
            *side[c] += o * y;
        }
        write = (write + 1) % (int) ring[0].size();
    }
};

/** AudioEngine::processChunk's shared reverb: 100 % wet on the send bus, returned into the sum. */
inline void reverbReturn (juce::dsp::Reverb& reverb, float* sendL, float* sendR, int n)
{
    float* channels[] { sendL, sendR };
    juce::dsp::AudioBlock<float> block (channels, 2, (size_t) n);
    reverb.process (juce::dsp::ProcessContextReplacing<float> (block));
}

} // namespace reference
