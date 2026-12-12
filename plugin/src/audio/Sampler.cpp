#include "BuildChain.h"

namespace dfx
{
namespace
{
    constexpr std::array<double, 11> rates { 0, 0.125, 0.25, 0.5, 1, 2, 1.0 / 6, 1.0 / 3, 2.0 / 3, 0.75, 4 };
    enum Color { filter, pitch, decay, swing, echoSend, spaceSend };
}

void Sampler::prepare (double sampleRate)
{
    rate = sampleRate;
    down = {};
    fade = std::max (1, (int) std::round (rate * 0.002));
    color.prepare (rate, 0.020);
    volume.prepare (rate, 0.020);
    echo.prepare (rate);
    reset();
}

void Sampler::reset()
{
    bank = lastPad = -1;
    started = false;
    roll = 0;
    voices = {};
    filters = {};
    echo.reset();
}

Pair Sampler::Head::read (const Sample& sample, double speed, double decayRate)
{
    if (! active || position >= (double) sample.frames.size())
    {
        active = false;
        return {};
    }
    const size_t index = (size_t) position;
    const auto& a = sample.frames[index];
    const auto& b = sample.frames[std::min (index + 1, sample.frames.size() - 1)];
    const float fraction = (float) (position - (double) index);
    const float gain = decayRate > 0 ? (float) std::exp (-age * decayRate) : 1;
    ++age;
    position += speed;
    return { gain * (a[0] + fraction * (b[0] - a[0])), gain * (a[1] + fraction * (b[1] - a[1])) };
}

Pair Sampler::process (const BuildControls& b, const Sounds* sounds, double ppq, double bps, bool playing, bool fireD, Pair& space)
{
    const int index = sounds ? sounds->index : -1;
    if (bank != index)
    {
        bank = index;
        voices = {};
        filters = {};
        echo.reset();
        lastPad = -1;
    }
    color.target = (float) b.color;
    volume.target = (float) b.volume;
    if (! started)
    {
        color.snap (color.target);
        volume.snap (volume.target);
        started = true;
    }
    const double c = color.next();
    const float gain = (float) std::pow (10.0, volume.next() / 20.0);
    const auto trigger = [&] (size_t i) {
        if (! sounds) return;
        auto& voice = voices[i];
        voice.previous = voice.current;
        voice.remaining = voice.current.active ? fade : 0;
        voice.current = { 0, 0, true };
        lastPad = (int) i;
    };
    bool pressed = false;
    for (size_t i = 0; i < down.size(); ++i)
        if ((b.pads[i] && ! down[i]) || (fireD && i == 3))
        {
            trigger (i);
            pressed = true;
        }
    observe (b);

    const int wanted = playing ? b.roll : 0;
    if (wanted > 0)
    {
        const double r = rates[(size_t) wanted];
        if (wanted != roll || ppq < lastPpq || ppq > lastPpq + 2 * bps)
        {
            // Engagement is strictly after now. A locate onto the grid plays that grid line.
            const auto cell = stepUnder (ppq, r);
            const bool landed = wanted == roll && std::abs (ppq - (double) cell * r) < 1e-9;
            nextBeat = (double) (cell + (landed ? 0 : 1)) * r;
            swung = false;
        }
        const double offset = swung && b.colorType == swing && c > 0 ? c * r / 3 : 0;
        if (ppq + 1e-9 >= nextBeat + offset)
        {
            if (lastPad >= 0)
            {
                if (! pressed) trigger ((size_t) lastPad);
                swung = ! swung;
            }
            nextBeat += r;
        }
    }
    lastPpq = ppq;
    roll = wanted;
    if (! sounds) return {};

    const double transpose = b.colorType == pitch ? std::exp2 (c) : 1;
    const double decayRate = b.colorType == decay && c < 0 ? 1 / (rate * 2 * std::pow (0.02, -c)) : 0;
    Pair bus {};
    for (size_t i = 0; i < voices.size(); ++i)
    {
        auto& voice = voices[i];
        const auto& sample = sounds->pads[i];
        const double speed = transpose * (sample.bpm > 0 ? bps * rate * 60 / sample.bpm : 1);
        auto x = voice.current.read (sample, speed, decayRate);
        if (voice.remaining > 0)
        {
            const auto old = voice.previous.read (sample, speed, decayRate);
            const float weight = (float) voice.remaining-- / (float) fade;
            for (size_t j = 0; j < 2; ++j)
                x[j] += weight * old[j];
        }
        for (size_t j = 0; j < 2; ++j)
            bus[j] += x[j];
    }
    if (b.colorType == filter && c != 0)
    {
        const double hz = c < 0 ? 20000 * std::pow (0.01, -c) : 20 * std::pow (1000, c);
        const float g = (float) std::tan (dsp::kPi * std::min (0.49, hz / rate));
        for (size_t i = 0; i < 2; ++i)
        {
            float low, high;
            filters[i].process (bus[i], g, 1.414f, low, high);
            bus[i] = c < 0 ? low : high;
        }
    }
    else
        filters = {};
    const float send = (float) std::abs (c);
    const auto returned = echo.process (bus, bps, 0.75, b.colorType == echoSend ? send : 0, 0.5f);
    for (size_t i = 0; i < 2; ++i)
    {
        bus[i] = (bus[i] + returned[i]) * gain;
        space[i] = b.colorType == spaceSend ? bus[i] * send : 0;
    }
    return bus;
}
} // namespace dfx
