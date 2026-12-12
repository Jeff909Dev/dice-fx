#pragma once

// Per-sample DSP blocks for the audio thread: the
// smoother, the TPT state-variable filter, the transient shaper, the crusher, knobShape and each
// lane FX knob's q. This plugin's modifiers add the shaper's SPEED and SUSTAIN, the crusher's rate and
// bits weighed apart, a TPT one-pole and a linear ramp. No allocation anywhere.

#include <algorithm>
#include <array>
#include <cmath>
#include <vector>

namespace dfx::dsp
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
    bool resting() const { return value == target; }
};

/** A straight line to its target over `seconds`: the 10 ms crossfades of the mode and BYPASS. */
struct Ramp
{
    float value = 0, target = 0, step = 1;

    void prepare (double sampleRate, double seconds) { step = (float) (1.0 / std::max (1.0, seconds * sampleRate)); }
    void snap (float v)     { value = target = v; }
    float next()
    {
        value = value < target ? std::min (target, value + step) : std::max (target, value - step);
        return value;
    }
};

/** A stereo delay tap. A change during a fade waits for it to finish, then the latest
    requested delay wins. An empty line or the first tempo needs no fade. */
class DelayTap
{
public:
    void prepare (double rate, double milliseconds)
    {
        fadeLength = std::max (1, (int) std::lround (milliseconds * 0.001 * rate));
    }

    void reset()
    {
        delay = 0;
        fadeAt = fadeLength;
    }

    std::array<float, 2> read (const std::array<std::vector<float>, 2>& line, int write, int wanted, bool empty = false)
    {
        if (wanted == 0)   // no tempo yet
            return {};
        if (wanted != delay && fadeAt >= fadeLength)
        {
            fadeFrom = delay;
            delay = wanted;
            fadeAt = empty || fadeFrom == 0 ? fadeLength : 0;
        }
        const auto back = [&] (int samples) {
            const int p = write - samples;
            return (size_t) (p < 0 ? p + (int) line[0].size() : p);
        };
        const size_t at = back (delay);
        float yl = line[0][at], yr = line[1][at];
        if (fadeAt < fadeLength)
        {
            const size_t from = back (fadeFrom);
            const float w = (float) (fadeAt + 1) / (float) (fadeLength + 1);
            yl = line[0][from] + w * (yl - line[0][from]);
            yr = line[1][from] + w * (yr - line[1][from]);
            ++fadeAt;
        }
        return { yl, yr };
    }

private:
    int delay = 0, fadeFrom = 0, fadeAt = 1, fadeLength = 1;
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

/** TPT one-pole, one channel: the low-pass of x at G = tan(pi fc / fs); x minus it is the high-pass. */
struct OnePole
{
    float s = 0;
    void reset() { s = 0; }
    float low (float x, float G)
    {
        const float v = (x - s) * G / (1.0f + G);
        const float lp = v + s;
        s = lp + v;
        return lp;
    }
};

/** the transient shaper: a fast and a slow envelope, their ratio marks the attacks. SPEED
    scales its four times; SUSTAIN shapes the tail (where the ratio is negative) as the amount
    shapes the attacks. */
struct TransientShaper
{
    float fast = 0, slow = 0;
    float fastAtt = 0, fastRel = 0, slowAtt = 0, slowRel = 0;
    double scale = 1;

    void prepare (double sampleRate)
    {
        fast = slow = 0;
        setScale (sampleRate, 1);
    }

    /** Each time times `s`: 0.5/30 ms fast, 20/200 ms slow at 1. */
    void setScale (double sampleRate, double s)
    {
        scale = s;
        auto c = [&] (double seconds) { return (float) std::exp (-1.0 / (seconds * s * sampleRate)); };
        fastAtt = c (0.0005); fastRel = c (0.030);
        slowAtt = c (0.020);  slowRel = c (0.200);
    }

    /** amount and sustain -1..+1. The gain for this sample, within +-12 dB. */
    float gainFor (float level, float amount, float sustain)
    {
        fast = level + (level > fast ? fastAtt : fastRel) * (fast - level);
        slow = level + (level > slow ? slowAtt : slowRel) * (slow - level);
        const float ratioDb = 20.0f * std::log10 ((fast + 1e-6f) / (slow + 1e-6f));
        const float gainDb = std::clamp (amount * std::clamp (ratioDb, 0.0f, 24.0f) + sustain * std::clamp (-ratioDb, 0.0f, 24.0f), -12.0f, 12.0f);
        return std::pow (10.0f, gainDb / 20.0f);
    }
};

/** the crusher with its two halves apart: sample-and-hold down to 1/8 of the rate at
    rateAmount 1, bit depth 16 -> 4 at bitAmount 1. */
struct Crusher
{
    float held = 0, phase = 1;
    float process (float x, float rateAmount, float bitAmount)
    {
        const float factor = 1.0f + 7.0f * rateAmount;
        phase += 1.0f / factor;
        if (phase >= 1.0f)
        {
            phase -= 1.0f;
            const float bits = 16.0f - 12.0f * bitAmount;
            const float steps = std::exp2 (bits - 1.0f);
            held = std::round (x * steps) / steps;
        }
        return held;
    }
    float process (float x, float amount) { return process (x, amount, amount); }
};

/** How far a knob at x (0..1) takes its FX: 1 - (1 - x)^q. */
inline float knobShape (float x, float q) { return 1.0f - std::pow (1.0f - x, q); }

/** Each lane FX knob's q in knobShape. The high-pass keeps q 1. */
namespace knobQ
{
    constexpr float drive = 4, crush = 4, lowPass = 1.5f, punch = 2;
}

/** The SVF's inverse Q at minimum resonance. */
constexpr float kFilterK = 1.414f;

} // namespace dfx::dsp
