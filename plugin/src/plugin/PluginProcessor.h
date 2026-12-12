#pragma once

#include "../audio/Analyser.h"
#include "../audio/Demo.h"
#include "../audio/Engine.h"
#include "../domain/PluginState.h"

#include <juce_audio_processors/juce_audio_processors.h>

/** The plugin. Its state lives in PluginState and its sound in Engine; processBlock resolves the
    transport (the host's or the internal clock) and feeds the spectrogram's analysers. */
class DiceFxProcessor final : public juce::AudioProcessor
{
public:
    DiceFxProcessor();
    /** A test host supplies its own temporary catalog. */
    explicit DiceFxProcessor (const juce::File& catalog);
    ~DiceFxProcessor() override = default;

    void prepareToPlay (double sampleRate, int samplesPerBlock) override;
    void releaseResources() override {}
    bool isBusesLayoutSupported (const BusesLayout& layouts) const override;
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;
    using juce::AudioProcessor::processBlock;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override                            { return true; }

    const juce::String getName() const override                { return JucePlugin_Name; }
    bool acceptsMidi() const override                          { return false; }
    bool producesMidi() const override                         { return false; }
    bool isMidiEffect() const override                         { return false; }
    /** The longest tails, measured on a click with --process: VERB at SIZE 1 falls 60 dB in 8.8 s;
        STEP's echo at FEEDBACK 1 and 3/16 at 124 BPM in 5.4 s (longer on lows and at slow tempos). */
    double getTailLengthSeconds() const override               { return 10.0; }

    int getNumPrograms() override                              { return 1; }
    int getCurrentProgram() override                           { return 0; }
    void setCurrentProgram (int) override                      {}
    const juce::String getProgramName (int) override           { return {}; }
    void changeProgramName (int, const juce::String&) override {}

    void getStateInformation (juce::MemoryBlock& destData) override;
    void setStateInformation (const void* data, int sizeInBytes) override;

    juce::AudioProcessorParameter* getBypassParameter() const override;

    dfx::PluginState& state()  { return pluginState; }
    /** Message thread: the SpectrumFrame since the last call. */
    dfx::spectrum::Frame takeFrame();
    void log (const juce::String& line);

private:
    /** The Standalone has no input bus: its input is DEMO (shared/contract.ts § Transport), so it
        never opens a microphone or asks for one. In a host, a stereo effect. */
    static BusesProperties buses();

    std::unique_ptr<juce::FileLogger> logger;
    dfx::PluginState pluginState;
    dfx::Engine engine { pluginState.params, pluginState.grid, pluginState.banks };
    dfx::Demo demo;   // the input when there is none: the Standalone's
    dfx::Analyser input, output;
    std::shared_ptr<bool> alive = std::make_shared<bool> (true);

    // Audio thread only.
    double rate = 44100;
    double internalPpq = 0;
    double lastHostPpq = 0, lastBlockBeats = 0;
    bool hostSaysPlaying = false, advancedLastBlock = false;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (DiceFxProcessor)
};
