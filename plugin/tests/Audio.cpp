#include "Audio.h"
#include "Test.h"

#include "../src/bridge/Contract.h"

#include <algorithm>

namespace dfxtest
{

Timeline& Timeline::tempo (long from, double bpm)
{
    const auto& p = partAt (from);
    parts.push_back ({ from, ppq (from), bpm, p.playing });
    return *this;
}

Timeline& Timeline::jump (long from, double toPpq)
{
    const auto& p = partAt (from);
    parts.push_back ({ from, toPpq, p.bpm, p.playing });
    return *this;
}

Timeline& Timeline::stop (long from)
{
    const auto& p = partAt (from);
    parts.push_back ({ from, ppq (from), p.bpm, false });
    return *this;
}

const Timeline::Part& Timeline::partAt (long i) const
{
    const Part* found = &parts.front();
    for (const auto& p : parts)
        if (p.from <= i)
            found = &p;
    return *found;
}

double Timeline::ppq (long i) const
{
    const auto& p = partAt (i);
    return p.playing ? p.ppq + (double) (i - p.from) * p.bpm / (60.0 * rate) : p.ppq;
}

juce::Optional<juce::AudioPlayHead::PositionInfo> PlayHead::getPosition() const
{
    PositionInfo info;
    info.setPpqPosition (timeline->ppq (sample));
    info.setBpm (timeline->bpm (sample));
    info.setIsPlaying (reportsPlaying && timeline->playing (sample));
    return info;
}

Plugin& Plugin::set (const std::string& id, double value)
{
    auto* param = processor->state().apvts.getParameter (id);
    if (param == nullptr)
        fail (__FILE__, __LINE__, "no parameter " + id);
    else
        param->setValueNotifyingHost (param->convertTo0to1 ((float) value));
    return *this;
}

float Plugin::raw (const std::string& id)
{
    const auto* value = processor->state().apvts.getRawParameterValue (id);
    if (value == nullptr)
        fail (__FILE__, __LINE__, "no parameter " + id);
    return value != nullptr ? value->load() : std::nanf ("");
}

Plugin& Plugin::grid (const dfx::StepFx& fx)
{
    processor->state().apply (dfx::cmd::StepSetGrid { fx });
    return *this;
}

Plugin& Plugin::prepare (double rate, int block)
{
    processor->setRateAndBufferSizeDetails (rate, block);
    processor->prepareToPlay (rate, block);
    return *this;
}

namespace
{
    Stereo playBlocks (DiceFxProcessor& p, const Stereo& in, int block, PlayHead* head, const std::function<void (long)>& beforeBlock)
    {
        const long n = (long) in.size();
        Stereo out (in.size());
        juce::AudioBuffer<float> buffer (2, block);
        juce::MidiBuffer midi;
        p.setPlayHead (head);
        for (long at = 0; at < n; at += block)
        {
            const int m = (int) std::min<long> (block, n - at);
            buffer.setSize (2, m, false, false, true);
            std::copy_n (in.l.data() + at, m, buffer.getWritePointer (0));
            std::copy_n (in.r.data() + at, m, buffer.getWritePointer (1));
            if (head != nullptr)
                head->sample = at;
            if (beforeBlock)
                beforeBlock (at);
            p.processBlock (buffer, midi);
            std::copy_n (buffer.getReadPointer (0), m, out.l.data() + at);
            std::copy_n (buffer.getReadPointer (1), m, out.r.data() + at);
        }
        return out;
    }
}

Stereo Plugin::play (const Stereo& in, int block, const Timeline& timeline, const std::function<void (long)>& beforeBlock)
{
    head->timeline = &timeline;
    return playBlocks (*processor, in, block, head.get(), beforeBlock);
}

Stereo Plugin::playWithoutHost (const Stereo& in, int block)
{
    return playBlocks (*processor, in, block, nullptr, {});
}

// ---------------------------------------------------------------------------------------------

Stereo silence (size_t n) { return Stereo (n); }

Stereo sine (size_t n, double hz, double amplitude, double rate)
{
    Stereo s (n);
    for (size_t i = 0; i < n; ++i)
        s.l[i] = s.r[i] = (float) (amplitude * std::sin (2.0 * kPi * hz * (double) i / rate));
    return s;
}

Stereo noise (size_t n, double amplitude, std::uint32_t seed, bool mono)
{
    Stereo s (n);
    std::uint32_t state = seed * 2654435761u + 1u;
    const auto next = [&state]
    {
        state = state * 1664525u + 1013904223u;
        return (double) (state >> 8) / 8388608.0 - 1.0;
    };
    for (size_t i = 0; i < n; ++i)
    {
        s.l[i] = (float) (amplitude * next());
        s.r[i] = mono ? s.l[i] : (float) (amplitude * next());
    }
    return s;
}

Stereo ramp (size_t n)
{
    Stereo s (n);
    for (size_t i = 0; i < n; ++i)
        s.l[i] = s.r[i] = (float) i / 131072.0f;
    return s;
}

Stereo bursts (size_t n, double hz, double everySeconds, double tau, double rate)
{
    Stereo s (n);
    const auto every = (long) std::lround (everySeconds * rate);
    for (size_t i = 0; i < n; ++i)
    {
        const double t = (double) ((long) i % every) / rate;
        s.l[i] = s.r[i] = (float) (std::sin (2.0 * kPi * hz * t) * std::exp (-t / tau));
    }
    return s;
}

Stereo clicks (size_t n, double bpm, double everyBeats, double amplitude, double rate)
{
    Stereo s (n);
    const double every = everyBeats * 60.0 / bpm * rate;
    for (double at = 0; at < (double) n; at += every)
    {
        const auto i = (size_t) std::ceil (at);
        if (i < n)
            s.l[i] = s.r[i] = (float) amplitude;
    }
    return s;
}

Stereo plus (const Stereo& a, const Stereo& b)
{
    Stereo s (a.size());
    for (size_t i = 0; i < a.size(); ++i)
    {
        s.l[i] = a.l[i] + b.l[i];
        s.r[i] = a.r[i] + b.r[i];
    }
    return s;
}

// ---------------------------------------------------------------------------------------------

double maxDiffDb (const Stereo& a, const Stereo& b, long shift, long from, long to)
{
    double worst = 0;
    for (long i = from; i < to; ++i)
    {
        worst = std::max (worst, (double) std::abs (a.l[(size_t) (i + shift)] - b.l[(size_t) i]));
        worst = std::max (worst, (double) std::abs (a.r[(size_t) (i + shift)] - b.r[(size_t) i]));
    }
    return worst > 0 ? 20.0 * std::log10 (worst) : -400.0;
}

double rmsDb (const std::vector<float>& x, long from, long to)
{
    double sum = 0;
    for (long i = from; i < to; ++i)
        sum += (double) x[(size_t) i] * x[(size_t) i];
    return sum > 0 ? 10.0 * std::log10 (sum / (double) (to - from)) : -400.0;
}

double largestJump (const Stereo& x, long from, long to)
{
    double worst = 0;
    for (long i = std::max (1L, from); i < to; ++i)
    {
        worst = std::max (worst, (double) std::abs (x.l[(size_t) i] - x.l[(size_t) i - 1]));
        worst = std::max (worst, (double) std::abs (x.r[(size_t) i] - x.r[(size_t) i - 1]));
    }
    return worst;
}

std::vector<double> powerSpectrum (const std::vector<float>& x, long from, int order)
{
    const int n = 1 << order;
    juce::dsp::FFT fft (order);
    std::vector<float> work (2 * (size_t) n, 0.0f);
    double windowSquares = 0;
    for (int i = 0; i < n; ++i)
    {
        const double w = 0.5 - 0.5 * std::cos (2.0 * kPi * i / n);
        windowSquares += w * w;
        work[(size_t) i] = (float) (x[(size_t) (from + i)] * w);
    }
    fft.performRealOnlyForwardTransform (work.data(), true);
    // Scaled so a full-scale sine's bins sum to 1 (0 dB), as the spectrogram reads it.
    const double scale = 2.0 / (n * windowSquares);
    std::vector<double> power ((size_t) n / 2 + 1);
    for (int j = 0; j <= n / 2; ++j)
    {
        const double re = work[(size_t) (2 * j)], im = work[(size_t) (2 * j + 1)];
        power[(size_t) j] = (re * re + im * im) * scale;
    }
    return power;
}

double bandDb (const std::vector<double>& power, double rate, double loHz, double hiHz)
{
    const double binHz = rate / (2.0 * (double) (power.size() - 1));
    double sum = 0;
    for (size_t j = 0; j < power.size(); ++j)
        if (const double hz = (double) j * binHz; hz >= loHz && hz < hiHz)
            sum += power[j];
    return db (sum);
}

double peakHz (const std::vector<double>& power, double rate)
{
    size_t best = 1;
    for (size_t j = 1; j + 1 < power.size(); ++j)
        if (power[j] > power[best])
            best = j;
    const double a = std::log (power[best - 1] + 1e-30), b = std::log (power[best] + 1e-30), c = std::log (power[best + 1] + 1e-30);
    const double offset = 0.5 * (a - c) / (a - 2.0 * b + c);
    const double binHz = rate / (2.0 * (double) (power.size() - 1));
    return ((double) best + offset) * binHz;
}

} // namespace dfxtest
