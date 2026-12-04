// The plugin's entry points. They live apart from PluginProcessor.cpp so DiceFxTests links the real
// processor without the editor and its WebView.

#include "PluginEditor.h"

juce::AudioProcessorEditor* DiceFxProcessor::createEditor()
{
    return new DiceFxEditor (*this);
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter()
{
    return new DiceFxProcessor();
}
