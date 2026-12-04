#pragma once

// SINGLE runs PITCH, DRIVE, CRUSH, FILTER, PUNCH, PAN and VERB in series.
// Each stage has an amount and two modifiers. Knobs are smoothed over 20 ms.
//
// The chain runs on the plugin's
// delayed timeline: its dry is the input `latency` samples ago, PITCH's shifter output lines up
// with it, and MOTION and AUTO read that sample's ppq. prepare() allocates; nothing else does.

#include "../domain/Params.h"
#include "Dsp.h"

#include <juce_audio_basics/juce_audio_basics.h>

#include <array>

namespace dfx
{

/** One kind's controls in its spec's units: on (0 or 1), amount, a and b. */
using SingleControls = std::array<std::array<float, 4>, kSingleKinds>;

class SingleChain
{
public:
    /** The smoothers snap to `controls`. Not on the audio thread. */
    void prepare (double sampleRate, const SingleControls& controls);
    /** Silence: every filter, envelope and the reverb empty, the smoothers on their targets. */
    void reset();
    void setTargets (const SingleControls& controls);
    /** Whether PITCH's shifted signal is heard now or by its target: it shifts, it is on and its
        MIX is over 0. Otherwise process() never reads `shifted`. */
    bool hearsPitch() const
    {
        const auto& wet = kinds[(size_t) SingleKind::pitch].on;
        return wet.value > 0.0f || wet.target > 0.0f;
    }

    /** n <= kMaxChunk samples. dry: the input on the delayed timeline; shifted: PITCH's shifter on
        the same timeline; lfo: sin(2 pi phase) of FX_LFO, one per sample. Writes out. */
    void process (const float* dryL, const float* dryR, const float* shiftedL, const float* shiftedR, const float* lfo,
                  float* outL, float* outR, int n);

    static constexpr int kMaxChunk = 32;

private:
    struct Kind
    {
        dsp::Smoothed on, amount, a, b;
    };
    Kind& kind (SingleKind k) { return kinds[(size_t) k]; }

    void updateFilter (float f, float reso, float motion, float lfo);
    void updateTilt (float tone);

    double sampleRate = 48000;
    std::array<Kind, kSingleKinds> kinds;

    // DRIVE's TONE: a first-order tilt around 1 kHz, from one TPT one-pole per side.
    dsp::OnePole tilt[2];
    float tiltTone = 0, tiltG = 0, tiltHigh = 1, tiltLow = 1;

    dsp::Crusher crusher[2];

    dsp::TptSvf svf[2];
    float filterG = 0, filterK = dsp::kFilterK, filterIsHigh = 0;
    int filterCountdown = 0;
    bool filterActive = false;

    dsp::TransientShaper shaper;
    float shaperSpeed = 0.5f;

    juce::Reverb reverb;
    float reverbSize = -1, reverbDamp = -1;
    bool reverbQuiet = true;
};

} // namespace dfx
