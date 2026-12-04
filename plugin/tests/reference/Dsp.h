#pragma once

// Small per-sample DSP blocks for the audio thread. No allocation after construction.

#include <algorithm>
#include <cmath>

namespace reference::dsp
{

constexpr double kPi = 3.14159265358979323846;

/** One-pole parameter smoother (~time constant in seconds). */
struct Smoothed
{
    float value = 0, target = 0, coeff = 1;

    void prepare (double sampleRate, double seconds)
    {
        coeff = (float) (1.0 - std::exp (-1.0 / (seconds * sampleRate)));
    }
    void snap (float v)     { value = target = v; }
    /** Lands on the target once a step no longer moves it: in float, value += coeff · (target −
        value) stalls short of it (7e-6 under 1 at 5 ms and 48 kHz). */
    float next()
    {
        const float moved = value + coeff * (target - value);
        value = moved == value ? target : moved;
        return value;
    }
};

/** Zavalishin TPT state-variable filter, one channel. */
struct TptSvf
{
    float ic1 = 0, ic2 = 0;
    void reset() { ic1 = ic2 = 0; }

    /** g = tan(pi fc / fs), k = 1/Q. Returns {low, high}. */
    void process (float x, float g, float k, float& low, float& high)
    {
        const float a1 = 1.0f / (1.0f + g * (g + k));
        const float v3 = x - ic2;
        const float v1 = a1 * ic1 + g * a1 * v3;
        const float v2 = ic2 + g * v1;
        ic1 = 2.0f * v1 - ic1;
        ic2 = 2.0f * v2 - ic2;
        low = v2;
        high = x - k * v1 - v2;
    }
};

/** 10 Hz one-pole DC blocker, one channel. */
struct DcBlocker
{
    float x1 = 0, y1 = 0, r = 0.9986f;
    void prepare (double sampleRate)  { r = (float) std::exp (-2.0 * kPi * 10.0 / sampleRate); x1 = y1 = 0; }
    float process (float x)           { const float y = x - x1 + r * y1; x1 = x; y1 = y; return y; }
};

/** Zero-latency stereo-linked peak limiter: instant attack, exponential release. The output
    never exceeds the ceiling because the applied gain is never above ceiling / |peak|. */
struct PeakLimiter
{
    float gain = 1, release = 0.9998f, ceiling = 0.966f;

    void prepare (double sampleRate, float ceilingDb)
    {
        release = (float) std::exp (-1.0 / (0.080 * sampleRate));
        ceiling = std::pow (10.0f, ceilingDb / 20.0f);
        gain = 1;
    }

    void process (float& l, float& r)
    {
        const float peak = std::max (std::abs (l), std::abs (r));
        const float limit = peak > ceiling ? ceiling / peak : 1.0f;
        gain = std::min (limit, 1.0f - release * (1.0f - gain));
        l *= gain;
        r *= gain;
    }
};

/** Transient shaper: a fast and a slow envelope; their ratio marks the attacks. */
struct TransientShaper
{
    float fast = 0, slow = 0;
    float fastAtt = 0, fastRel = 0, slowAtt = 0, slowRel = 0;

    void prepare (double sampleRate)
    {
        auto c = [&] (double s) { return (float) std::exp (-1.0 / (s * sampleRate)); };
        fastAtt = c (0.0005); fastRel = c (0.030);
        slowAtt = c (0.020);  slowRel = c (0.200);
        fast = slow = 0;
    }

    /** amount -1..+1. Returns the gain for this sample (up to +/-12 dB on attacks). */
    float gainFor (float level, float amount)
    {
        fast = level + (level > fast ? fastAtt : fastRel) * (fast - level);
        slow = level + (level > slow ? slowAtt : slowRel) * (slow - level);
        const float ratioDb = 20.0f * std::log10 ((fast + 1e-6f) / (slow + 1e-6f));
        const float gainDb = std::clamp (amount * std::clamp (ratioDb, 0.0f, 24.0f), -12.0f, 12.0f);
        return std::pow (10.0f, gainDb / 20.0f);
    }
};

/** Bit depth 16 -> 4 and sample-and-hold down to 1/8 of the rate, one channel. */
struct Crusher
{
    float held = 0, phase = 1;
    float process (float x, float amount)
    {
        const float factor = 1.0f + 7.0f * amount;
        phase += 1.0f / factor;
        if (phase >= 1.0f)
        {
            phase -= 1.0f;
            const float bits = 16.0f - 12.0f * amount;
            const float steps = std::exp2 (bits - 1.0f);
            held = std::round (x * steps) / steps;
        }
        return held;
    }
};

inline float dbToGain (float db) { return std::pow (10.0f, db / 20.0f); }

/** The seam of a lane shorter than its loop: 5 ms, the Voice's fade (live::loopFile). */
inline int laneSeam (double sampleRate) { return std::max (1, (int) std::lround (0.005 * sampleRate)); }

/** Sample i (0 <= i < laneSamples) of a lane: its loop of loopSamples tiled sample by sample to the
    lane's length. A lane shorter than its loop starts again with its loop carrying on under it,
    faded out over `seam` samples, so the wrap never clicks. The Voice reads a lane through it and
    live::loopFile writes a lane's file with it. */
inline float laneSample (const float* loop, long loopSamples, long laneSamples, int seam, long i)
{
    if (laneSamples >= loopSamples || i >= seam)
        return loop[i % loopSamples];
    const float w = (float) (seam - i) / (float) seam;
    return loop[i] * (1.0f - w) + loop[(laneSamples + i) % loopSamples] * w;
}

/** shared/contract.ts LOW_CUT_HZ */
constexpr double kLowCutHz = 150;

/** A 4th-order (24 dB/oct) Butterworth high- or low-pass, two channels: two TPT SVF sections each. */
struct Butterworth
{
    /** The two sections' 1/Q. */
    static constexpr float kK[2] { 1.847759f, 0.765367f };

    float g = 0;
    bool high = true;
    TptSvf svf[2][2];

    Butterworth() = default;
    Butterworth (double hz, double sampleRate, bool highPass) { prepare (hz, sampleRate, highPass); }

    void prepare (double hz, double sampleRate, bool highPass)
    {
        g = (float) std::tan (kPi * std::min (hz, 0.45 * sampleRate) / sampleRate);
        high = highPass;
        for (auto& channel : svf)
            for (auto& section : channel)
                section.reset();
    }

    float process (float x, int channel)
    {
        for (int s = 0; s < 2; ++s)
        {
            float lo = 0, hi = 0;
            svf[channel][s].process (x, g, kK[s], lo, hi);
            x = high ? hi : lo;
        }
        return x;
    }
};

/** The sidechain's gain, one function for an arrangement's ducked files and for the Voice: at
    most depthDb down, reached 2 ms after a hit, then back up in an exponential of time constant
    releaseSeconds. Of the last hit and the one before it, the deeper wins: the last one is still
    in its attack while the one before releases. sinceLast and sincePrev are the seconds since
    them, negative when there is none. */
inline float duckGain (double sinceLast, double sincePrev, double depthDb, double releaseSeconds)
{
    constexpr double kAttack = 0.002;
    const double release = std::max (1e-3, releaseSeconds);
    const auto reduction = [&] (double dt) { return dt < 0 ? 0.0 : dt < kAttack ? dt / kAttack : std::exp (-(dt - kAttack) / release); };
    const double depth = std::max (reduction (sinceLast), reduction (sincePrev));
    return depth <= 0 || depthDb <= 0 ? 1.0f : (float) std::pow (10.0, -depthDb * depth / 20.0);
}

/** How far a lane FX knob at x (0..1) takes its FX: 1 - (1 - x)^q. 0 is off and 1 is where it
    always was; a q over 1 brings the change into the knob's first half. */
inline float knobShape (float x, float q) { return 1.0f - std::pow (1.0f - x, q); }

/** Each lane FX knob's q in knobShape. With every lane of the demos playing, a quarter of DRIVE,
    CRUSH, FILTER and PUNCH sounds 20 LU or less under the mix, half of it 15 LU or less, and VERB
    already did. The high-pass keeps q 1. */
namespace knobQ
{
    constexpr float drive = 4, crush = 4, lowPass = 1.5f, punch = 2;
}

/** A lane's FX before its pan, volume and verb send, in Voice's order: drive, crush, filter, punch,
    each knob through its knobShape and then its 20 ms smoother. The Voice plays through it, and an
    arrangement prints its files through it, so a printed file is what the lane plays. */
struct LaneFx
{
    Smoothed drive, crush, filter, punch, highPassFrom;
    TptSvf svf[2];
    Crusher crusher[2];
    TransientShaper shaper;
    float filterG = 0, filterIsHigh = 0;
    int filterCountdown = 0;
    double sampleRate = 44100;

    /** The filter's high-pass starts where the lane's low cut is, so none of the knob is under it. */
    static float highPassFloor (bool lowCut) { return lowCut ? (float) kLowCutHz : 20.0f; }
    static float shapedFilter (float f) { return f < 0 ? -knobShape (-f, knobQ::lowPass) : f; }
    static float shapedPunch (float p) { return p < 0 ? -knobShape (-p, knobQ::punch) : knobShape (p, knobQ::punch); }

    /** The smoothers snap to these knobs. lowCut: the lane plays through the low cut. */
    void prepare (double rate, float d, float c, float f, float p, bool lowCut)
    {
        sampleRate = rate;
        for (auto* s : { &drive, &crush, &filter, &punch, &highPassFrom })
            s->prepare (rate, 0.020);
        drive.snap (knobShape (d, knobQ::drive));
        crush.snap (knobShape (c, knobQ::crush));
        filter.snap (shapedFilter (f));
        punch.snap (shapedPunch (p));
        highPassFrom.snap (highPassFloor (lowCut));
        for (auto& s : svf)
            s.reset();
        shaper.prepare (rate);
        filterCountdown = 0;
    }

    void setTargets (float d, float c, float f, float p, bool lowCut)
    {
        drive.target = knobShape (d, knobQ::drive);
        crush.target = knobShape (c, knobQ::crush);
        filter.target = shapedFilter (f);
        punch.target = shapedPunch (p);
        highPassFrom.target = highPassFloor (lowCut);
    }

    void process (float& l, float& r)
    {
        // drive: tanh with gain compensation, crossfaded in so 0 is a true bypass
        if (const float d = drive.next(); d > 1e-4f)
        {
            const float g = 1.0f + 15.0f * d * d;
            const float comp = 1.0f / std::sqrt (g);
            l += d * (std::tanh (g * l) * comp - l);
            r += d * (std::tanh (g * r) * comp - r);
        }

        if (const float c = crush.next(); c > 1e-4f)
        {
            l = crusher[0].process (l, c);
            r = crusher[1].process (r, c);
        }

        // filter: negative = LP 20 kHz -> 200 Hz, positive = HP from highPassFrom -> 5 kHz, exponential
        const float floorHz = highPassFrom.next();
        if (const float f = filter.next(); std::abs (f) > 1e-4f)
        {
            if (--filterCountdown <= 0)
            {
                filterCountdown = 32;
                const double fc = f < 0 ? 20000.0 * std::pow (0.01, -f) : floorHz * std::pow (5000.0 / floorHz, f);
                filterG = (float) std::tan (kPi * std::min (fc, 0.45 * sampleRate) / sampleRate);
                filterIsHigh = f > 0 ? 1.0f : 0.0f;
            }
            float low, high;
            svf[0].process (l, filterG, 1.414f, low, high);
            l = filterIsHigh > 0 ? high : low;
            svf[1].process (r, filterG, 1.414f, low, high);
            r = filterIsHigh > 0 ? high : low;
        }

        const float p = punch.next();
        const float shaped = shaper.gainFor (std::max (std::abs (l), std::abs (r)), p);
        if (std::abs (p) > 1e-3f)
        {
            l *= shaped;
            r *= shaped;
        }
    }
};

} // namespace reference::dsp
