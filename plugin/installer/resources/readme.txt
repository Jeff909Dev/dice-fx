{name} for macOS 11 or later, on Apple silicon and Intel Macs.

WHICH FORMAT SHOULD I USE?

• Ableton Live, Bitwig Studio, Cubase, FL Studio, Reaper, Studio One: VST3
• Logic Pro and GarageBand: Audio Unit
• No DAW: the Standalone app, which plays its own demo loop through the effects

After installing, rescan plug-ins in your DAW if it was open.

UPGRADING

The previous version is removed before the new one is installed, under any name it had, so two versions never mix. Development copies in your own Library (~/Library/Audio/Plug-Ins and ~/Applications) are removed too, so your DAW lists {name} only once. The Standalone app keeps its settings.

UNINSTALLING

Delete these items:

• /Library/Audio/Plug-Ins/VST3/{name}.vst3
• /Library/Audio/Plug-Ins/Components/{name}.component
• /Applications/{name}.app
