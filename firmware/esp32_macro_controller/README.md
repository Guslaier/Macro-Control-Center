# ESP32 BLE HID Macro Controller Firmware

Firmware for ESP32-WROOM acting as a Bluetooth keyboard and mouse (BLE HID) with multi-core FreeRTOS scheduling.

## Architectural Highlights
1. **FreeRTOS Dual-Task Architecture**:
   - `TaskSerial` (Core 0, Priority 2): Non-blocking serial packet parser (`[HEADER]:[PAYLOAD]\n`) & telemetry broadcaster.
   - `TaskMacro` (Core 1, Priority 1): Real-time macro execution engine. Uses 10ms interruptible delay slices to guarantee instant stop/pause response.
2. **Bluetooth Identity**:
   - Appears as `Logitech MX Keys Wireless`, Vendor ID `0x046D`, Product ID `0xB35B`, Manufacturer `Logitech Inc.`. It is not a Logitech product.
   - This does not stop online games from detecting macros or banning accounts.
3. **Memory Wear Protection**:
   - Write to Flash (`Preferences`) ONLY triggered upon receiving `SYNC` packet.
   - Runtime execution reads exclusively from RAM structs.
4. **Timing Variation**:
   - Hardware RNG (`esp_random()`) calculated per keystroke for duration jitter (`±ms`).
   - Configurable micro-pause (1-3s random delay every N loops).
5. **Fail-safes**:
   - Hardware Kill Switch on GPIO 0 (BOOT button). The interrupt only sets a flag, the tasks do the rest.
   - Host Watchdog: stops the macro when the app has been silent for 2 seconds.
   - BLE Disconnect Watchdog: pauses the macro and releases all keys if the BLE connection drops.
   - One lock covers every state change and key press, so no key can go down after a stop.
   - Serial writes never block.
6. **Live Mode** (since 2.2.0):
   - After `CMD:LIVE` the app sends single key and mouse actions, and the board answers each one. The app uses this for flows.
   - Nothing is written to flash. The kill switch, the host watchdog and `CMD:STOP` end it and release everything.
7. **Status LED** (GPIO 2): on while running or in live mode, blinking while paused.

The serial protocol and the flashing steps are described in the [main README](../../README.md).
