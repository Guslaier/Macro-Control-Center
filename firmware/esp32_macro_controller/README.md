# ESP32 BLE HID Macro Controller Firmware

Firmware for ESP32-WROOM acting as a spoofed Bluetooth Keyboard (BLE HID) with multi-core FreeRTOS scheduling.

## Architectural Highlights
1. **FreeRTOS Dual-Task Architecture**:
   - `TaskSerial` (Core 0, Priority 2): Non-blocking serial packet parser (`[HEADER]:[PAYLOAD]\n`) & telemetry broadcaster.
   - `TaskMacro` (Core 1, Priority 1): Real-time macro execution engine. Uses 10ms interruptible delay slices to guarantee instant stop/pause response.
2. **Anti-Cheat Mitigation (Device Spoofing)**:
   - Spoofs Vendor ID (`0x046D`), Product ID (`0xB35B`), Manufacturer (`Logitech Inc.`), and Device Name (`Logitech MX Keys Wireless`).
   - Zero Espressif strings in BLE advertisement packets or HID descriptor.
3. **Memory Wear Protection**:
   - Write to Flash (`Preferences`) ONLY triggered upon receiving `SYNC` packet.
   - Runtime execution reads exclusively from RAM structs.
4. **Humanization Engine**:
   - Hardware RNG (`esp_random()`) calculated per keystroke for duration jitter (`±ms`).
   - Configurable micro-pause (1-3s random delay every N loops).
5. **Fail-safes**:
   - Hardware Kill Switch on GPIO 0 (BOOT button). The interrupt only sets a flag, the tasks do the rest.
   - Host Watchdog: stops the macro when the app has been silent for 2 seconds.
   - BLE Disconnect Watchdog: pauses the macro and releases all keys if the BLE connection drops.
   - One lock covers every state change and key press, so no key can go down after a stop.
   - Serial writes never block.
6. **Status LED** (GPIO 2): on while running, blinking while paused.

The serial protocol and the flashing steps are described in the [main README](../../README.md).
