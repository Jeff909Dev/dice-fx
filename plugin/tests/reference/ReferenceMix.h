#pragma once

// Test-only pan and reverb reference functions.

#include "Dsp.h"

#include <juce_dsp/juce_dsp.h>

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

/** AudioEngine::processChunk's shared reverb: 100 % wet on the send bus, returned into the sum. */
inline void reverbReturn (juce::dsp::Reverb& reverb, float* sendL, float* sendR, int n)
{
    float* channels[] { sendL, sendR };
    juce::dsp::AudioBlock<float> block (channels, 2, (size_t) n);
    reverb.process (juce::dsp::ProcessContextReplacing<float> (block));
}

} // namespace reference
