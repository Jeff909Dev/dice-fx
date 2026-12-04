#pragma once

// A bare AudioProcessor to host a PluginState in the tests, as DiceFxProcessor does in the plugin.

#include "../src/bridge/Contract.h"
#include "../src/domain/PluginState.h"

namespace dfxtest
{

struct Host final : juce::AudioProcessor
{
    explicit Host (bool standalone = false)
        : juce::AudioProcessor (BusesProperties().withInput ("In", juce::AudioChannelSet::stereo()).withOutput ("Out", juce::AudioChannelSet::stereo())),
          state (*this, standalone)
    {
    }

    dfx::PluginState state;

    const juce::String getName() const override { return "Host"; }
    void prepareToPlay (double, int) override {}
    void releaseResources() override {}
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override {}
    double getTailLengthSeconds() const override { return 0; }
    bool acceptsMidi() const override { return false; }
    bool producesMidi() const override { return false; }
    juce::AudioProcessorEditor* createEditor() override { return nullptr; }
    bool hasEditor() const override { return false; }
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram (int) override {}
    const juce::String getProgramName (int) override { return {}; }
    void changeProgramName (int, const juce::String&) override {}
    void getStateInformation (juce::MemoryBlock& data) override { data = state.save(); }
    void setStateInformation (const void* data, int size) override { state.restore (data, size); }
};

/** A command as the bridge parses it, applied: the parse's or the apply's error, or "". */
inline std::string run (dfx::PluginState& state, const juce::var& command)
{
    auto parsed = dfx::bridge::parseCommand (command);
    if (const auto* why = std::get_if<std::string> (&parsed))
        return *why;
    return state.apply (std::get<dfx::Command> (parsed)).value_or ("");
}

/** A JSON object from text, for commands. */
inline juce::var json (const char* text) { return juce::JSON::parse (juce::String (text)); }

} // namespace dfxtest
