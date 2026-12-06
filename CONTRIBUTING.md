# Building Effectista

Use a Mac with Git, Xcode and its command line tools, CMake 3.22 or later, and Node.js 26 with npm. The setup script fetches the pinned JUCE revision from its upstream repository.

```sh
npm --prefix ui ci
npm --prefix ui run type-check
npm --prefix ui run lint
npm --prefix ui test
npm run plugin:test
npm run installer
```

The installer build produces and verifies a universal package in `dist/`. For a quicker native build, use `npm --prefix ui run build` then `npm run plugin:build`. The bundles are in `plugin/build/DiceFx_artefacts/Release/`.

To work on the editor, run `npm --prefix ui run dev` and open the local address in a browser. The mock engine exercises controls and the spectrogram. `npm --prefix ui run shots` checks the compact and minimum layouts in headless Chromium after `npm --prefix ui exec -- playwright install chromium`.

The source under `shared/` defines the UI/engine contract. Preserve host parameter IDs and order so existing sessions still load. Include the host, sample rate, buffer size and tests you ran when reporting an audio issue or sending a change.
