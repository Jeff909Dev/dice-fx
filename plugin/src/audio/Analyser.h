#pragma once

// The spectrogram's analysis of one signal (shared/contract.ts § The spectrogram): the audio thread
// pushes each block, the editor's timer takes a SpectrumSide SPECTRUM_FPS times a second. The audio
// side writes a ring of the mid, (L + R) / 2, one of the side, (L - R) / 2, and a waveform column,
// lock-free and allocation-free; the FFTs run on the message thread, in take().

#include "../domain/Spectrum.h"

#include <juce_dsp/juce_dsp.h>

#include <atomic>
#include <memory>
#include <optional>
#include <vector>

namespace dfx
{

class Analyser
{
public:
    Analyser();

    /** Before the audio thread pushes at a new rate. */
    void prepare (double sampleRate) noexcept;

    /** Audio thread. Either channel may be the other one (mono). `ppq`, when given, is where each
        sample played; take() then says where its window's centre did. */
    void push (const float* left, const float* right, int samples, const double* ppq = nullptr) noexcept;

    /** Message thread: the bands of the latest window and the column since the last take; and in
        `centrePpq`, when asked and the pushes carried a ppq, the ppq of the window's centre. */
    spectrum::Side take (std::optional<double>* centrePpq = nullptr);

private:
    /** Room for the largest window (2^14 samples at 192 kHz) and a block written during a take. */
    static constexpr int kRingOrder = 15;
    static constexpr std::uint32_t kRingSize = 1u << kRingOrder;

    std::vector<float> ring, sideRing;
    std::vector<double> ppqRing;   // each sample's ppq, beside it in `ring`
    std::atomic<bool> timed { false };
    std::atomic<std::uint32_t> written { 0 };
    std::atomic<double> rate { 48000 };

    // The waveform column since the last take: min and max as floats, the energy as one word (the
    // sum of the squares in the low half, the samples in the high one) so a take never splits a block.
    std::atomic<float> lowest { 0 }, highest { 0 };
    std::atomic<std::uint64_t> energy { 0 };

    // Message thread.
    struct Bands
    {
        int first, last;   // the bins [first, last] whose centre is in the band
    };
    void plan (double sampleRate);
    /** The kBands levels of the window of `source` that ends at `end`. */
    std::array<int, spectrum::kBands> levels (const std::vector<float>& source, std::uint32_t end);
    double plannedRate = 0;
    int order = 0;
    std::unique_ptr<juce::dsp::FFT> fft;
    std::vector<float> window, work;
    std::array<Bands, spectrum::kBands> bins {};
    double scale = 1;
};

} // namespace dfx
