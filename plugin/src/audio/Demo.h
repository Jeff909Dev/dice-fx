#pragma once

// DEMO (shared/contract.ts § Transport): the Standalone's input, which has no audio input of its
// own. Two bars of house drums and bass, synthesized sample by sample from the transport's
// position: a kick on every beat, a clap on 2 and 4, a closed hat on the offbeats and a bass on
// the offbeat 16ths. Being a function of the position, it plays in time at any tempo and the same
// in any block; with the clock stopped it is silent. No sample file anywhere, no allocation.

namespace dfx
{

class Demo
{
public:
    void prepare (double sampleRate) { rate = sampleRate; }

    /** Writes n samples: the first at `ppq`, then one every `beatsPerSample`; silence unless playing. */
    void render (float* left, float* right, int n, double ppq, double beatsPerSample, bool playing) const;

private:
    double rate = 48000;
};

} // namespace dfx
