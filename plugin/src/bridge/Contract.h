#pragma once

// The C++ mirror of shared/contract.ts at the WebView boundary: every juce::var that crosses it is
// parsed or built here and nowhere else.

#include "../domain/Command.h"
#include "../domain/Spectrum.h"

#include <juce_core/juce_core.h>

#include <variant>

namespace dfx::bridge
{

/** NATIVE_COMMAND, the three events and the editor's own dfx_hover. */
inline constexpr const char* kNativeCommand = "dfx_command";
inline constexpr const char* kEventState = "dfx_state";
inline constexpr const char* kEventTransport = "dfx_transport";
inline constexpr const char* kEventSpectrum = "dfx_spectrum";
inline constexpr const char* kEventHover = "dfx_hover";

/** A Command, or the reason it was rejected. */
std::variant<Command, std::string> parseCommand (const juce::var& value);

/** A StepFx as the engine keeps what it is sent: normalized, anything missing or out of range at
    its default, as shared/step-fx.ts normalizeStepFx does. */
StepFx stepFxOf (const juce::var& value);
/** StepFx, as EngineState.step carries it. */
juce::var toVar (const StepFx& fx);
/** StepGrid: the grid alone, as step.setGrid sends it and the saved state keeps it. */
juce::var gridVar (const StepFx& fx);
/** SingleFx. */
juce::var toVar (const SingleFx& fx);
/** ParamSpec. */
juce::var toVar (const ParamSpec& spec);
/** EngineState. */
juce::var toVar (const EngineView& view);
/** TransportTick. */
juce::var transportTick (double ppq, double bpm, bool playing, bool fromHost);
/** SpectrumFrame. */
juce::var toVar (const spectrum::Frame& frame);

juce::var ok();
juce::var failure (const std::string& error);

} // namespace dfx::bridge
