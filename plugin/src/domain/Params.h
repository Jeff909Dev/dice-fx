#pragma once

// The host parameters (shared/contract.ts § SINGLE and § Host parameters): the SINGLE kinds' spec
// table, mirrored by hand, and every parameter built from it and from STEP_FX_SPECS in host order.
// shared/golden/params.json and param-set.json pin both against the TypeScript.

#include "StepFx.h"

#include <juce_audio_processors/juce_audio_processors.h>

#include <array>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

namespace dfx
{

/** MODES. */
enum class Mode { single, step };
inline constexpr std::array<const char*, 2> kModeIds { "single", "step" };
inline constexpr double kModeXfadeMs = 10;

/** SINGLE_FX_KINDS, in chain order. */
enum class SingleKind { pitch, drive, crush, filter, punch, pan, delay, verb };
inline constexpr int kSingleKinds = 8;
/** SINGLE_KINDS_AFTER_STEP: added after the first release, so their parameters follow STEP's. */
inline constexpr std::array<SingleKind, 1> kSingleKindsAfterStep { SingleKind::delay };
inline constexpr double kFxLfoBeats = 4;

/** DELAY_TIMES: TIME's choices, each a label and its length in beats. */
struct DelayTime
{
    const char* label;
    double beats;
};
inline constexpr std::array<DelayTime, 7> kDelayTimes { {
    { "1/16", 0.25 }, { "1/8T", 1.0 / 3.0 }, { "1/8", 0.5 }, { "3/16", 0.75 }, { "1/4", 1 }, { "3/8", 1.5 }, { "1/2", 2 },
} };
/** DELAY_MAX_SECONDS, DELAY_XFADE_MS, DELAY_FEEDBACK and DELAY_DAMP_HZ. */
inline constexpr double kDelayMaxSeconds = 4, kDelayXfadeMs = 20, kDelayFeedback = 0.9, kDelayDampHz = 4000;

/** Unit: how a value reads. `note` is an index into kDelayTimes. */
enum class Unit { percent, bipolar, semitones, cents, db, times, note };
const char* unitId (Unit unit);

struct KnobSpec
{
    const char* label;
    double min, max, def;
    Unit unit;
    /** 0 is continuous. */
    double step;
};

/** SINGLE_FX_SPECS. */
struct SingleSpec
{
    const char* id;
    const char* label;
    KnobSpec amount, a, b;
};
extern const std::array<SingleSpec, kSingleKinds> kSingleSpecs;

/** SingleFxSlot, and SingleFx in SINGLE_FX_KINDS order. */
struct SingleSlot
{
    bool on = true;
    double amount = 0, a = 0, b = 0;
    friend bool operator== (const SingleSlot&, const SingleSlot&) = default;
};
using SingleFx = std::array<SingleSlot, kSingleKinds>;
/** Every kind on at its spec's defaults: the INIT preset. */
SingleFx defaultSingle();

/** OUTPUT_DB and INTERNAL_BPM. */
inline constexpr double kOutputMinDb = -24, kOutputMaxDb = 12;
inline constexpr double kInternalBpmMin = 40, kInternalBpmMax = 240, kInternalBpmDefault = 124;

enum class ParamType { real, boolean, choice, integer };

/** ParamSpec. */
struct ParamSpec
{
    std::string id;
    std::string name;
    ParamType type = ParamType::real;
    double min = 0, max = 1, def = 0, step = 0;
    Unit unit = Unit::percent;
    std::vector<std::string> choices;
    int version = 1;
};

/** PARAMS: every host parameter in host order. Never reorder or rename, only append. */
const std::vector<ParamSpec>& paramSpecs();
const ParamSpec* findParam (std::string_view id);

/** The ids: "<kind>.on|amount|a|b", "step.<kind>.on|amount|option", "mode", "mix", "output", "bypass". */
std::string singleId (SingleKind kind, const char* slot);
std::string stepId (StepKind kind, const char* field);

/** paramValue: what the engine keeps of a value for that parameter. Rounding is floor(x + 0.5). */
double paramValue (const ParamSpec& spec, double value);
/** keepParam: param.set's parse, the value kept or why it is rejected. */
std::variant<double, std::string> keepParam (std::string_view id, double value);

/** The APVTS layout: PARAMS in order, with each parameter’s AU version hint. */
juce::AudioProcessorValueTreeState::ParameterLayout createLayout();

/** A value as the host shows it: "+3 st", "-12.5 ct", "42 %", "-35", "1.60x", "-6.0 dB", "3/16". */
juce::String displayValue (const ParamSpec& spec, double value);

} // namespace dfx
