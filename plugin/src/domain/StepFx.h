#pragma once

// STEP FX as data (shared/contract.ts § STEP, shared/step-fx.ts): the step grid, the boundary's
// normalisation, the step under the transport and the dice.

#include <array>
#include <cmath>
#include <cstdint>
#include <string>

namespace dfx
{

/** shared/contract.ts STEP_FX_KINDS, in order. */
enum class StepKind { repeat, reverse, tape, gate, filter, crush, echo, verb };
inline constexpr int kStepKinds = 8;

/** STEP_RATES: a step is an 8th, a 16th or a 32nd note. */
enum class StepRate { eighth, sixteenth, thirtySecond };
double stepRateBeats (StepRate rate);

/** STEP_FX_SPECS: the kind's id, whether it has an amount and its default, its option count and default. */
struct StepSpec
{
    const char* id;
    bool hasAmount;
    double amount;
    int options;
    int option;
};
extern const std::array<StepSpec, kStepKinds> kStepSpecs;

/** STEP_REPEAT_SLICE_BEATS and STEP_ECHO_TIME_BEATS: SLICE's and TIME's options in beats. */
inline constexpr std::array<double, 3> kRepeatSliceBeats { 0.25, 0.125, 0.0625 };
inline constexpr std::array<double, 3> kEchoTimeBeats { 0.25, 0.5, 0.75 };
/** STEP_FX_XFADE_MS. */
inline constexpr double kStepXfadeMs = 3;

struct StepRow
{
    bool on = true;
    /** Bit s: step s is active. */
    std::uint32_t steps = 0;
    double amount = 0;
    int option = 0;
    friend bool operator== (const StepRow&, const StepRow&) = default;
};

/** shared/contract.ts StepFx. Default-constructed, defaultStepFx(): 16 sixteenths, every row on and empty. */
struct StepFx
{
    int steps = 16;   // 16 | 32
    StepRate rate = StepRate::sixteenth;
    std::array<StepRow, kStepKinds> rows = defaultRows();

    const StepRow& row (StepKind k) const   { return rows[(size_t) k]; }
    StepRow& row (StepKind k)               { return rows[(size_t) k]; }
    static std::array<StepRow, kStepKinds> defaultRows();
    friend bool operator== (const StepFx&, const StepFx&) = default;
};

/** normalizeStepFx: steps 16 or 32, amounts 0..1 (0 without one), options in range, steps under
    `steps`, and a step held by more than one of tape, reverse and repeat kept by the first. */
StepFx normalized (StepFx fx);

/** hasStepFx: a row that is on has a step. */
bool hasStepFx (const StepFx& fx);

/** mulberry32, the dice's generator, as shared/step-fx.ts draws it. */
struct Mulberry32
{
    std::uint32_t a;
    explicit Mulberry32 (std::uint32_t seed) : a (seed) {}
    double next();
};

/** diceStepFx: a pattern on base's grid for a track of the role group `group` ("drums", "bass",
    "music", "vocal", "fx"); the same seed deals the same pattern as shared/step-fx.ts. */
StepFx diceStepFx (std::uint32_t seed, double density, const StepFx& base, const std::string& group);

/** GROUP_IDS of shared/contract.ts: the dice's role groups. */
inline constexpr std::array<const char*, 5> kGroupIds { "drums", "bass", "music", "vocal", "fx" };

/** The step under ppq, counted from ppq 0 and negative before it: floor (ppq / stepBeats). */
inline std::int64_t stepUnder (double ppq, double stepBeats) { return (std::int64_t) std::floor (ppq / stepBeats + 1e-9); }

/** Where step `step` falls in a pattern of `steps`: its remainder, taken positive. */
inline int inPattern (std::int64_t step, int steps)
{
    const auto g = step % steps;
    return (int) (g < 0 ? g + steps : g);
}

/** stepAt: the step of the pattern under the transport at ppq. The grid is anchored to ppq 0 and
    runs back before it as it runs forward (shared/golden/step-at.json). */
inline int stepAt (const StepFx& fx, double ppq) { return inPattern (stepUnder (ppq, stepRateBeats (fx.rate)), fx.steps); }

/** STEP_CAPTURE_SECONDS: how much incoming audio repeat, reverse and tape can read back. */
inline constexpr double kStepCaptureSeconds = 20;

} // namespace dfx
