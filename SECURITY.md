# Security

Effectista processes audio buffers supplied by the host. The Standalone synthesizes its own input. The WebView loads its JavaScript and fonts from the installed bundle. The processor writes a local diagnostic log under `~/Library/Logs/Effectista/`. Its test automation hook reads a local script only when the Standalone is explicitly started with `DICEFX_STEPS`.

The macOS installer requests administrator access to install the selected bundles for all users. On upgrade, the preinstall scripts remove earlier copies of the selected bundles from the install folder and the logged-in user's plug-in or Applications folder. The scripts are in [plugin/installer/scripts](plugin/installer/scripts).

The latest release receives security fixes. Report a suspected vulnerability privately using [Report a vulnerability](https://github.com/Jeff909Dev/effectista/security/advisories/new). Include the version and steps that demonstrate the problem. Remove personal paths and device names from logs.
