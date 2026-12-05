# DroidDeck LBK support

The plugin prepares a native ARM64 runtime for LBK Launcher 2.25.2 during the LBK installation flow. DroidDeck installs that verified AppImage version and checks its pinned SHA-256 before replacing an existing installation. It also verifies the official Electron 44.9.1 ARM64 archive before extraction. The AppImage remains the source of the application and its resources. Other LBK versions are not automatically assembled with this runtime until verified.

After successful setup, the plugin writes an LBK Launcher shortcut to the desktop and a menu entry using the native runtime and software rendering. When a DroidDeck-imported LBK AppImage exists, the per-user menu entry uses the same desktop ID and overrides its system entry. Existing unmanaged entries at those target paths are backed up before replacement.

For the DroidDeck Android app list, the imported LBK AppImage's `AppRun` is replaced with a native-runtime wrapper and its FEX setting is set to `off`. The original `AppRun` and FEX setting are backed up in the imported app directory before the first replacement. Reinstalling LBK through the plugin reapplies the wrapper.

`spellfix-arm64.bin` is the ARM64 SQLite extension compiled from `spellfix.c`, the public domain source distributed with LBK Launcher v2.25.2. It was cross-compiled with Clang for `aarch64-linux-gnu` and linked as a shared library. The runtime loads it as `resources/extensions/spellfix.so`.

`lbk-controller-xbox360.vdf` is the Steam Input layout for the LBK shortcut. The installer copies it to Steam's controller templates. On launch, the plugin attempts to select it when exactly one controller is connected and Steam reports no user-selected layout. Existing user-selected layouts are preserved. Automatic selection depends on Steam's controller APIs and should be checked in Gaming Mode.
