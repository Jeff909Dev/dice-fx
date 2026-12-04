#pragma once

// shared/contract.ts Command, as plugin/src/bridge/Contract.cpp parses it, and the EngineState the
// engine draws from (EngineView).

#include "Params.h"

#include <cstdint>
#include <string>
#include <variant>

namespace dfx
{

namespace cmd
{
    struct UiReady {};
    /** id is a known parameter and value what paramValue keeps (the parse checked both). */
    struct ParamSet { std::string id; double value; };
    struct ParamGesture { std::string id; bool begin; };
    /** Only the grid counts: steps, rate and each row's steps, normalized. */
    struct StepSetGrid { StepFx grid; };
    /** group is one of kGroupIds; density 0..1. */
    struct StepDice { std::uint32_t seed; double density; std::string group; };
    struct PresetLoad { std::string name; };
    struct TransportSetPlaying { bool playing; };
    /** Clamped to the internal clock's range. */
    struct TransportSetBpm { double bpm; };
}

using Command = std::variant<cmd::UiReady, cmd::ParamSet, cmd::ParamGesture, cmd::StepSetGrid, cmd::StepDice, cmd::PresetLoad,
                             cmd::TransportSetPlaying, cmd::TransportSetBpm>;

/** EngineState, the fields the bridge sends. */
struct EngineView
{
    Mode mode = Mode::single;
    SingleFx single = defaultSingle();
    StepFx step;
    double mix = 1, output = 0;
    bool bypass = false;
    std::string preset;
    bool presetModified = false;
    double internalBpm = kInternalBpmDefault;
    bool fromHost = false;
    double bpm = kInternalBpmDefault;
    bool playing = false;
    bool standalone = false;
};

} // namespace dfx
