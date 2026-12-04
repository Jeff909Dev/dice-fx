#pragma once

// DiceFxTests --process: a WAV file through the real DiceFxProcessor, offline, as a host plays it.
//
//   DiceFxTests --process <in.wav> <out.wav> --bpm N
//       [--preset NAME]                       a factory preset (SINGLE)
//       [--mode single|step]
//       [--set <param id>=<value> ...]        any host parameter in its spec's units: drive.amount=0.6, step.gate.on=0
//       [--grid <StepGrid JSON>]              the step grid as step.setGrid takes it
//       [--dice SEED [--group drums|bass|music|vocal|fx] [--density D]]   step.dice (drums, 0.5 by default)
//       [--block N]                           the host's block, 512 by default
//       [--tail SECONDS]                      silence played after the input, for the tails (0 by default)
//       [--played <out.json>]                 what played: { bpm, sampleRate, block, latency, inputSamples,
//                                             outputSamples, state: EngineState after the commands }
//
// The transport plays from ppq 0 at --bpm. The output is the input's length plus the tail, at the
// input's rate, with the plugin's latency taken out, as a host's delay compensation does; 32-bit
// float. They apply in this order: preset, mode, grid, dice, set.

#include <ostream>
#include <string>
#include <vector>

namespace dfxtest
{

/** args: what follows --process. Prints what it did to `out` and why it failed to `err`; 0 or 1. */
int processCommand (const std::vector<std::string>& args, std::ostream& out, std::ostream& err);

} // namespace dfxtest
