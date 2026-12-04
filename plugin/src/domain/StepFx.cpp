#include "StepFx.h"

#include <algorithm>
#include <cmath>
#include <vector>

namespace dfx
{

const std::array<StepSpec, kStepKinds> kStepSpecs { {
    { "repeat", false, 0.0, 3, 1 },
    { "reverse", false, 0.0, 0, 0 },
    { "tape", false, 0.0, 2, 0 },
    { "gate", true, 1.0, 0, 0 },
    { "filter", true, 0.6, 2, 0 },
    { "crush", true, 0.6, 0, 0 },
    { "echo", true, 0.45, 3, 2 },
    { "verb", true, 0.4, 0, 0 },
} };

double stepRateBeats (StepRate rate)
{
    return rate == StepRate::eighth ? 0.5 : rate == StepRate::sixteenth ? 0.25 : 0.125;
}

std::array<StepRow, kStepKinds> StepFx::defaultRows()
{
    std::array<StepRow, kStepKinds> rows;
    for (size_t k = 0; k < rows.size(); ++k)
        rows[k] = { true, 0, kStepSpecs[k].hasAmount ? kStepSpecs[k].amount : 0.0, kStepSpecs[k].option };
    return rows;
}

StepFx normalized (StepFx fx)
{
    if (fx.steps != 16 && fx.steps != 32)
        fx.steps = 16;
    const std::uint32_t inRange = fx.steps == 32 ? 0xffffffffu : 0xffffu;
    for (size_t k = 0; k < fx.rows.size(); ++k)
    {
        auto& row = fx.rows[k];
        const auto& spec = kStepSpecs[k];
        row.steps &= inRange;
        row.amount = ! spec.hasAmount ? 0.0 : std::isfinite (row.amount) ? std::clamp (row.amount, 0.0, 1.0) : spec.amount;
        if (row.option < 0 || row.option >= spec.options)
            row.option = spec.option;
    }
    std::uint32_t held = 0;
    for (const auto kind : { StepKind::tape, StepKind::reverse, StepKind::repeat })
    {
        auto& steps = fx.row (kind).steps;
        steps &= ~held;
        held |= steps;
    }
    return fx;
}

bool hasStepFx (const StepFx& fx)
{
    return std::any_of (fx.rows.begin(), fx.rows.end(), [] (const StepRow& r) { return r.on && r.steps != 0; });
}

double Mulberry32::next()
{
    a += 0x6d2b79f5u;
    std::uint32_t t = a;
    t = (t ^ (t >> 15)) * (t | 1u);
    t ^= t + (t ^ (t >> 7)) * (t | 61u);
    return (double) (t ^ (t >> 14)) / 4294967296.0;
}

namespace
{
    /** STEP_DICE_WEIGHTS, in STEP_FX_KINDS order. */
    const std::array<double, kStepKinds>& weightsOf (const std::string& group)
    {
        static const std::array<double, kStepKinds> drums { 4, 2, 1, 2, 1, 1, 1, 0.5 }, bass { 1, 0.5, 2, 3, 2, 0.5, 0, 0 },
            music { 1, 2, 1, 2, 2, 0.5, 2, 2 }, vocal { 2, 1, 1, 1, 1, 0, 4, 3 }, fx { 1, 2, 1, 1, 1, 1, 2, 2 };
        return group == "drums" ? drums : group == "bass" ? bass : group == "music" ? music : group == "vocal" ? vocal : fx;
    }

    template <typename Weights>
    size_t pick (Mulberry32& rng, const Weights& weights)
    {
        double total = 0;
        for (const double w : weights)
            total += w;
        double r = rng.next() * total;
        for (size_t i = 0; i < weights.size(); ++i)
        {
            r -= weights[i];
            if (r < 0 && weights[i] > 0)
                return i;
        }
        size_t last = weights.size() - 1;
        while (last > 0 && ! (weights[last] > 0))
            --last;
        return last;
    }

    double round2 (double x) { return std::round (x * 100) / 100; }

    struct Slot
    {
        int end;
        double weight;
        bool barEnd, last;
    };

    bool isPosition (StepKind k) { return k == StepKind::repeat || k == StepKind::reverse || k == StepKind::tape; }
}

StepFx diceStepFx (std::uint32_t seed, double density, const StepFx& base, const std::string& group)
{
    Mulberry32 rng (seed);
    const int steps = base.steps;
    const double rb = stepRateBeats (base.rate);
    const int perBeat = (int) std::round (1.0 / rb);
    const int perBar = 4 * perBeat;
    const int bars = std::max (1, (int) std::round ((double) steps / perBar));
    std::vector<Slot> slots;
    for (int b = 0; b < bars; ++b)
    {
        const int barStart = b * perBar;
        const int end = std::min (steps, barStart + perBar);
        const bool last = b == bars - 1;
        slots.push_back ({ end, last ? 4.0 : 2.0, true, last });
        for (const auto& [beat, weight] : { std::pair { 2, 1.0 }, std::pair { 1, 0.5 }, std::pair { 3, 0.5 } })
        {
            const int at = barStart + beat * perBeat;
            if (at < end)
                slots.push_back ({ at, weight, false, false });
        }
    }

    StepFx fx = base;
    for (auto& row : fx.rows)
    {
        row.on = true;
        row.steps = 0;
    }
    bool dealt[kStepKinds] {};
    std::uint32_t moved = 0, gated = 0;
    const int count = std::min ((int) slots.size(), 1 + (int) std::floor (std::clamp (density, 0.0, 1.0) * 3 * bars));
    const auto& kindWeights = weightsOf (group);

    for (int e = 0; e < count; ++e)
    {
        std::vector<double> slotWeights;
        for (const auto& s : slots)
            slotWeights.push_back (s.weight);
        const auto i = pick (rng, slotWeights);
        const Slot slot = slots[i];
        slots.erase (slots.begin() + (std::ptrdiff_t) i);
        const std::array<double, 4> lengths { 0.25, 0.5, 1, 2 };
        const double beats = slot.barEnd ? lengths[pick (rng, std::array<double, 4> { 1, 2, 3, slot.last ? 1.0 : 0.0 })]
                                         : lengths[pick (rng, std::array<double, 2> { 2, 2 })];
        const int n = std::max (1, (int) std::round (beats / rb));
        const auto kind = (StepKind) pick (rng, kindWeights);

        if (! dealt[(size_t) kind])
        {
            dealt[(size_t) kind] = true;
            auto& row = fx.row (kind);
            switch (kind)
            {
                case StepKind::repeat:
                    row.option = beats <= 0.5 ? (rng.next() < 0.5 ? 1 : 2) : (rng.next() < 0.5 ? 0 : 1);
                    break;
                case StepKind::tape:
                    row.option = rng.next() < 0.75 ? 0 : 1;
                    break;
                case StepKind::gate:
                    row.amount = 1;
                    break;
                case StepKind::filter:
                    row.option = group == "drums" ? 1 : group == "bass" || group == "music" ? 0 : (rng.next() < 0.5 ? 0 : 1);
                    row.amount = round2 (0.55 + 0.3 * rng.next());
                    break;
                case StepKind::crush:
                    row.amount = round2 (0.45 + 0.35 * rng.next());
                    break;
                case StepKind::echo:
                    row.option = rng.next() < 0.6 ? 2 : 1;
                    row.amount = round2 (0.35 + 0.25 * rng.next());
                    break;
                case StepKind::verb:
                    row.amount = round2 (0.3 + 0.2 * rng.next());
                    break;
                case StepKind::reverse:
                    break;
            }
        }

        for (int s = std::max (0, slot.end - n); s < slot.end; ++s)
        {
            const std::uint32_t bit = 1u << s;
            if (isPosition (kind))
            {
                if ((moved | gated) & bit)
                    continue;
                moved |= bit;
            }
            else if (kind == StepKind::gate)
            {
                if (moved & bit)
                    continue;
                gated |= bit;
            }
            fx.row (kind).steps |= bit;
        }
    }
    return normalized (fx);
}

} // namespace dfx
