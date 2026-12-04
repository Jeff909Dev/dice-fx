# Third-party code

These dependencies are vendored at the upstream commits listed below. When updating a dependency, update its pin and license notice together.

| Folder | Origin | Commit | Licence |
|---|---|---|---|
| `signalsmith-stretch/` | https://github.com/Signalsmith-Audio/signalsmith-stretch | `88061fd4eda56a2353c5d65c74aa3f4ccf76f9da` (main, 2026-10-22, after tag `1.4.0`; moves Linear to `0.6.6`) | MIT (`signalsmith-stretch/LICENSE.txt`) |
| `signalsmith-linear/` | https://github.com/Signalsmith-Audio/linear | `7bb1c8f36794d6980080ce817c91f8da8fe56a66` (tag `0.6.6`, the version Stretch's `CMakeLists.txt` asks for at that commit) | MIT (`signalsmith-linear/LICENSE.txt`) |

Only the headers, the licences and the READMEs are copied; `tests/`, `cmd/` and `web/` stay out. Linear uses Accelerate on macOS (`SIGNALSMITH_USE_ACCELERATE`, as its own CMake does). PITCH uses them.

The UI's font, Geist (SIL OFL 1.1), lives in `ui/src/assets/fonts` with its licence, `OFL-Geist.txt`. The plugin draws no native text, so it carries no font of its own.
