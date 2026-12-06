# Reference DSP for the native tests

The native tests use the reference headers in this directory to calculate expected samples independently of the production processor. `SingleTests.cpp` compares each SINGLE stage at its neutral modifier settings. `StepEngineTests.cpp` compares the STEP processing rows on a tempo-aligned signal.

- `Dsp.h` contains the reference filter, crusher and transient shaper.
- `StepFxDsp.h` implements the step effects used by the comparisons.
- `ReferenceMix.h` defines the expected stereo balance, delay and reverb behavior.

Change a reference only when the intended audio behavior changes. Review the reference and the production implementation separately.
