#include "BuildChain.h"

namespace dfx
{
void BuildMotion::prepare (double rate)
{
    started = down = armed = false;
    last = {};
    remaining = leaving = 0;
    previousAmount = 0;
    fadeLength = std::max (1, (int) std::round (rate * 0.010));
    amount.prepare (rate, 0.020);
    for (auto& s : levers)
        s.prepare (rate, 0.020);
}

BuildFrame BuildMotion::next (const BuildControls& b, double ppq, bool playing)
{
    last.fireD = last.clearTails = false;
    if (! b.on)
    {
        armed = down = false;
        if (++leaving > fadeLength)
        {
            started = false;
            last = {};
            remaining = 0;
        }
        return last;
    }
    leaving = 0;
    if (! last.dropped && b.drop && ! down)
    {
        const double phrase = 16 << b.length;
        boundary = (double) (stepUnder (ppq, phrase) + 1) * phrase;
        armed = true;
    }
    down = b.drop;
    if (armed && (! playing || ppq + 1e-9 >= boundary))
    {
        if (! started) last = contributions (b);
        armed = false;
        last.dropped = last.fireD = true;
        remaining = fadeLength;
    }
    else if (last.dropped && previousAmount >= 0.05 && b.amount < 0.05)
        last.dropped = false;
    previousAmount = b.amount;

    // Fade the complete parallel path against dry, including both returns, but
    // never the new pad. The last sample flushes all memory except the sampler.
    if (remaining > 0)
    {
        last.wet = (float) --remaining / (float) fadeLength;
        if (remaining == 0)
        {
            last.clearTails = true;
            amount.snap (0);
            for (auto& s : levers) s.snap (0);
            last.macro = {};
            last.spiral = 0;
            last.spiralOn = false;
        }
    }
    else if (! last.dropped)
        last = contributions (b);
    return last;
}

BuildFrame BuildMotion::contributions (const BuildControls& b)
{
    enum Type { noise, filter, spiral, verb, roll, pitch };
    std::array<bool, 6> held {};
    for (size_t i = 0; i < b.leverOn.size(); ++i)
        if (b.leverOn[i])
            held[(size_t) b.leverType[i]] = true;
    const auto smooth = [this] (dsp::Smoothed& s, float target) {
        if (! started)
            s.snap (target);
        s.target = target;
        if (target == 0 && s.value < 1e-5f)
            s.snap (0);
        return s.next();
    };
    const float value = smooth (amount, (float) b.amount);
    // Compare settled controls in plain units so e.g. .7f never misses the .7 threshold.
    auto m = buildMacro (amount.resting() ? b.amount : value);
    for (size_t i = 0; i < levers.size(); ++i)
        smooth (levers[i], held[i] ? 1.0f : 0.0f);
    started = true;
    m.noise = std::max (m.noise, (double) levers[noise].value);
    m.filter = std::max (m.filter, (double) levers[filter].value);
    m.verb = std::max (m.verb, 0.6 * levers[verb].value);
    if (held[roll] || levers[roll].value > m.roll)
        m.cycles = 4;
    m.roll = std::max (m.roll, (double) levers[roll].value);
    m.pitch = std::max (m.pitch, 12.0 * levers[pitch].value);
    return { m, levers[spiral].value, held[spiral] };
}

void BuildEcho::prepare (double rate)
{
    for (auto& channel : line)
        channel.resize ((size_t) std::ceil (4 * rate) + 1);
    tap.prepare (rate, kDelayXfadeMs);
    coefficient = (float) (1 - std::exp (-2 * dsp::kPi * kDelayDampHz / rate));
    reset();
}

void BuildEcho::reset()
{
    if (! empty)
        for (auto& channel : line)
            std::fill (channel.begin(), channel.end(), 0);
    tap.reset();
    empty = true;
    write = 0;
    damp = {};
}

Pair BuildEcho::process (Pair in, double bps, double beats, float send, float feedback)
{
    if (empty && send == 0)
        return {};
    const int delay = (int) std::clamp (std::round (beats / bps), 1.0, (double) line[0].size() - 1);
    const auto out = tap.read (line, write, delay, empty);
    for (size_t i = 0; i < 2; ++i)
    {
        damp[i] += coefficient * (out[i] - damp[i]);
        line[i][(size_t) write] = send * in[i] + feedback * damp[i];
    }
    empty = false;
    if (++write == (int) line[0].size())
        write = 0;
    return out;
}

void BuildChain::prepare (double sampleRate)
{
    rate = sampleRate;
    sampler.prepare (rate);
    gate.prepare (rate, 0.002);
    spiral.prepare (rate);
    juce::Reverb::Parameters p;
    p.roomSize = 0.85f;
    p.damping = 0.3f;
    p.dryLevel = 0;
    p.wetLevel = 1;
    reverb.setParameters (p);
    reverb.setSampleRate (rate);
    reset();
}

void BuildChain::reset()
{
    sampler.reset();
    clearEffects();
}

void BuildChain::clearEffects()
{
    hp = {};
    noise.reset();
    random = Mulberry32 (0x51a1u);
    gate.snap (0);
    reverb.reset();
    spiral.reset();
    spiralOn = false;
    spiralBeats = 0;
}

Pair BuildChain::process (Pair dry, Pair shifted, const BuildFrame& frame, double ppq, double bps, Pair space)
{
    if (frame.clearTails)
        clearEffects();
    const auto& m = frame.macro;
    Pair x = m.pitch > 0 ? shifted : dry;
    const auto warp = [this] (double hz) { return (float) std::tan (dsp::kPi * std::min (hz / rate, 0.49)); };
    if (m.filter > 0)
    {
        const float g = warp (20 * std::pow (100, m.filter));
        for (size_t i = 0; i < 2; ++i)
        {
            float low;
            hp[i].process (x[i], g, 1, low, x[i]);
        }
    }
    else
        hp = {};

    gate.target = (stepUnder (ppq, 0.5 / m.cycles) & 1) != 0 ? 1.0f : 0.0f;
    const float gain = 1 - (float) m.roll * gate.next();
    float added = 0;
    if (m.noise > 0)
    {
        const float g = warp (400 * std::pow (20, m.noise));
        constexpr float k = 0.7f;
        const float white = (float) (2 * random.next() - 1);
        float low, high;
        noise.process (white, g, k, low, high);
        // TPT band-pass variance for uniform [-1,1] white noise. Keep level independent of rate.
        const float variance = g / (3 * k * (1 + g * (g + k)));
        added = (white - low - high) / (k * std::sqrt (variance)) * (float) (0.25 * m.noise * m.noise);
    }
    Pair send;
    for (size_t i = 0; i < 2; ++i)
    {
        x[i] = gain * x[i] + added;
        send[i] = x[i] * (float) m.verb + space[i];
    }
    reverb.processStereo (&send[0], &send[1], 1);
    for (size_t i = 0; i < 2; ++i)
        x[i] += send[i];

    if (frame.spiralOn && ! spiralOn)
        spiralBeats = 0;
    spiralOn = frame.spiralOn;
    const double tap = 0.25 / (1 << (int) std::min (3.0, std::floor (spiralBeats + 1e-9)));
    const auto echo = spiral.process (x, bps, tap, frame.spiral, 0.8f);
    if (spiralOn)
        spiralBeats += bps;
    for (size_t i = 0; i < 2; ++i)
    {
        x[i] += echo[i];
        if (frame.wet < 1 && frame.wet > 0)
            x[i] = dry[i] + frame.wet * (x[i] - dry[i]);
    }
    return x;
}
} // namespace dfx
