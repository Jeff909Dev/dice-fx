# Implementation notes

## WebKit inside a plugin

- **One `fillRect` per column on a canvas.** WebKit draws a canvas in its GPU process with Core Animation's CoreGraphics. That CoreGraphics fills a path made of many small rectangles by merging them into one shape, one rectangle at a time. A kick's waveform as one path of 1592 one-pixel rectangles cost 30 ms per draw, and a drag on the STEP FX grid dropped up to 10 frames. One `fillRect` per column drew the same pixels in 0.8 ms. `ui/src/components/spectrogram/painter.ts` keeps it that way for the spectrogram and its strip: its `PaintCtx` type has no `rect`, no `fill` and no path, the picture is written as pixels with `putImageData`, and the strip is a handful of `fillRect`s a frame.
- **No hover in a window that is not key.** WebKit gives a page no mouse move without a button while its window is not the key one, so there is no `pointerover` and no `:hover`. In Live the plugin window often is not key. The editor watches the mouse with its own tracking area and sends `dfx_hover`, and the tooltip layer uses it. CSS `:hover` still follows WebKit alone.
- **WebKit reads the real mouse button.** A synthetic release while the real button is held arrives as a move. The STEP FX grid ends a stroke on a `pointermove` with `button === 0` (`ui/src/domain/step-stroke.ts`).
- **Scrollbars differ.** The WKWebView of macOS 26 knows `scrollbar-color` and draws the thin platform bar, 13 px wide, while Chromium's is 11 px. `globals.css` styles both, and the shots pin classic scroll bars so the PNGs never depend on the Mac's setting.
- **Space belongs to the host.** A button focused by a click would eat Space and click itself again. `useSpacePassthrough` drops that focus. A control reached with the keyboard keeps Space.
- **The page can lag the audio.** A full state goes out only when something changes, so the header reads the play state, the BPM and the clock source from the 30 Hz transport tick instead. Never interpolate the playhead in two places: the tick corrects a reference and one `requestAnimationFrame` loop draws.
- **A focus ring needs `outline-solid`.** With Tailwind 4, `outline-none` sets `--tw-outline-style: none`, and `focus-visible:outline` reads that variable and draws nothing. The controls use `focus-visible:outline-solid`.

## JUCE and hosts

- **Grid edits and the dirty flag.** JUCE's VST3 wrapper maps `nonParameterStateChanged` to `setDirty(true)`. Its AU wrapper ignores that flag and only announces `ClassInfo` alongside a latency, parameter metadata or program change. The processor has no public JUCE call to announce it alone. A grid edit changes none of those, and resending a parameter could write automation on an armed track.
- **Automation arrives on the input's timeline.** The engine keeps each value with the audio it arrived with through the reported latency.
- **Live as an AU never says it plays.** Infer play from a block's advance in ppq, including negative positions. A loop can jump for one block after a regular advance. The next block must advance again, and a stationary ppq releases STEP (`PluginProcessor::processBlock`).
- **Hosts save from any thread.** `getStateInformation` must be safe from any thread, and `setStateInformation` applies the state on the message thread.
- **A state without a parameter keeps the old value.** `AudioProcessorValueTreeState::replaceState` leaves a parameter the new tree has no child for at the value it had. A state saved before DELAY existed has no `delay.*`, so `PluginState::restore` adds each missing parameter at its default first.
- **The AU registrar caches.** After installing an AU, quit `AudioComponentRegistrar` so hosts see the new one. The installer's postinstall does it.
- **Installer overlays payloads.** Files left from an older bundle stay inside the new one and break its signature seal. Each preinstall removes the previous bundle and the console user's development copy.
- **Never trust "it compiles".** Golden fixtures keep the engine and the mock in sync. A rule that lives twice gets a golden file before it gets a second implementation.

## Design system

- **The amber budget.** Amber is for the logo, the primary action, the selection, the playhead while it plays and the keyboard focus ring. A toggle that is on is white on a raised surface, never amber.
- **Never dim with opacity.** A disabled control uses `--dfx-disabled`. A muted color is a computed mix (`ui/src/theme/color.ts`).
- **The 4 px grid.** Every control height is a multiple of 4. The shots' audit checks it, with contrast (3:1 at least), text size (10 px at least), clipping and scrollbars.
- **Canvases map 1:1 to device pixels.** Size the backing store from `devicePixelContentBoxSize`, and the CSS box to backing divided by the device pixel ratio.
