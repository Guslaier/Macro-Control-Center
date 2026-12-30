# Macro Control Center 2.2
> **Isolated Hardware Orchestrator & Anti-Cheat Neutralized BLE Macro System**

---

## ⚡ Overview

**Macro Control Center** is an isolated, hardware-level macro automation platform engineered for zero-detection gaming automation and precision workflow scripting. 

Unlike conventional software macro utilities (e.g. AutoHotkey, Razer Synapse, Logitech G Hub) which inject code, hook system APIs, or emulate inputs at the OS driver level, this system offloads execution to an **ESP32 microcontroller** operating as an isolated **Hardware BLE HID Keyboard**.

### 🛡️ Why Hardware Isolation?
- **Zero OS Injection**: The target gaming PC receives genuine standard Bluetooth HID reports identical to an authentic physical keyboard.
- **Kernel Anti-Cheat Neutralization**: Ring-0 anti-cheat engines (Vanguard, Easy Anti-Cheat, BattlEye, Ricochet) cannot detect synthetic input hooks because no software hooks exist on the target machine.
- **Device Identity Spoofing**: The ESP32 spoofs a genuine **Logitech MX Keys Wireless Keyboard** (Vendor ID `0x046D`, Product ID `0xB35B`, Manufacturer `Logitech Inc.`). There are zero Espressif strings in the BLE advertisement or HID descriptor.

```
+-------------------------------------------------------------+
|                     CONTROL WORKSTATION                     |
|  +-------------------------------------------------------+  |
|  | Electron Desktop UI / Floating Transparent HUD        |  |
|  | - React 19 + Vite 6                                   |  |
|  | - Focus Guard (Win32 Event Hook via FocusMonitor.exe) |  |
|  +---------------------------+---------------------------+  |
|                              | USB Serial (115200 baud)     |
+------------------------------|------------------------------+
                               v
+-------------------------------------------------------------+
|                  ISOLATED HARDWARE (ESP32)                  |
|  +-------------------------------------------------------+  |
|  | FreeRTOS Dual-Task Architecture                       |  |
|  | - Core 0: Serial Command Parser & Telemetry Loop      |  |
|  | - Core 1: Jitter Macro Engine (Hardware RNG)          |  |
|  | - Memory Wear Protection (RAM Execution + Flash Sync) |  |
|  +---------------------------+---------------------------+  |
|                              | Bluetooth BLE HID            |
+------------------------------|------------------------------+
                               v
+-------------------------------------------------------------+
|                      TARGET GAMING PC                       |
|   Recognized as: Genuine "Logitech MX Keys Wireless"        |
|   Anti-Cheat Status: Fully Undetected & Natural Input       |
+-------------------------------------------------------------+
```

---

## 📦 System Architecture & Features

### 1. Hardware Firmware (`firmware/esp32_macro_controller`)
- **FreeRTOS Dual-Core Architecture**:
  - `TaskSerial` (Core 0, Priority 2): Non-blocking serial packet parser (`[HEADER]:[PAYLOAD]\n`) & telemetry loop.
  - `TaskMacro` (Core 1, Priority 1): Real-time macro execution engine. Uses 10ms interruptible delay slices for instant stop/pause response.
- **Humanization & Jitter Engine**:
  - Keystroke press and delay duration randomized via hardware RNG (`esp_random()`).
  - Configurable micro-pauses (1-3s random delay every N loops) to mimic natural human breaks.
- **Memory Wear Protection**:
  - Runtime execution reads exclusively from high-speed RAM.
  - Non-volatile storage (`Preferences`) is written only when an explicit `SYNC` command is issued.
- **Hardware Fail-safes**:
  - Physical Kill Switch on GPIO 0 (`BOOT` button) with hardware debouncing.
  - BLE Disconnection Watchdog: Automatically halts macro and clears all pressed keys if BLE connection is lost.

### 2. Client Desktop Application (`client/`)
- **Three pages**: *Run* shows the selected macro as a row of keycaps and lists all macros, *Edit* changes them, *Settings* holds the rest. Start, Pause and Stop stay at the bottom of every page.
- **Display Size**: Opens at 120%. Choose 100% to 150% in Settings, or press `Ctrl +`, `Ctrl -` and `Ctrl 0`.
- **Floating Panel**: A small always-on-top panel (button next to Minimize, also shown while a macro runs) with the state, Pause and Stop.
- **Pause When You Leave the Window**: `FocusMonitor.exe` watches which window is in front. The macro pauses when you leave the chosen window and carries on when you come back.
- **Macro Editor**: Record keys (combos such as Ctrl+C are kept), turn text into key presses, undo/redo, drag to reorder, and checks for size, unknown keys and keys that are never released.
- **Run Control**: Run timer, finished loops, time left, and an optional auto-stop after a set number of minutes. The *Board log* on the Run page shows every message to and from the board.
- **Safe Data**: Macros are stored in `%APPDATA%\Macro Control Center\macro-data.json` with an automatic `.bak`. Settings can back up and restore all macros.
- **Automatic Reconnect**: Reconnects and reloads the macro when the board is plugged back in, unless you pressed Disconnect.
- **Custom App Icons**: Multi-resolution Windows icon (`.ico`) and high-res asset (`.png`) for taskbar, windows, and titlebars.

---

## 🚀 Prerequisites

Before building or running the project, ensure you have:
1. **Node.js**: `v20` or higher (`npm test` needs `v22+`).
2. **ESP32 Board**: ESP32-WROOM-32 or compatible development board.
3. **Operating System**: Windows 10/11 (for C# Win32 Focus Guard integration).
4. **Firmware Toolchain**: [Arduino IDE](https://www.arduino.cc/en/software) with the ESP32 core 3.x, or PlatformIO.

---

## 🛠️ Step-by-Step Build & Run Guide

### Part 1: Client Application (Electron + Vite + React)

#### 1. Install Dependencies
From the project root directory:
```bash
npm run install:client
```
Or directly inside the `client/` folder:
```bash
cd client
npm install
```

#### 2. Run in Development Mode
To launch the Vite development server with hot-reload and Electron simultaneously:
```bash
# From workspace root:
npm run electron:dev

# Or inside client/ directory:
cd client
npm run electron:dev
```

#### 3. Build Web Assets for Production
To bundle the React client using Vite:
```bash
# From workspace root:
npm run build

# Or inside client/ directory:
cd client
npm run build
```
Built production assets will be placed in `client/dist/` with all icons and favicons bundled.

#### 4. Run the App
Builds the UI and opens the desktop app. If Electron was not fully installed, this also repairs it.
```bash
# From workspace root:
npm run start

# Or inside client/ directory:
cd client
npm run start
```

---

#### 5. Run the Tests
```bash
npm test
```

---

### Part 2: ESP32 Firmware Flashing

Close Macro Control Center first, because only one program can use the COM port. Plug the board straight into the PC, not through a hub.

#### Option A: Using Arduino IDE
1. Open `Boards Manager` and install `esp32` by Espressif Systems, version 3.x.
2. Install **`ArduinoJson`** (v7.x) with the Library Manager. The BLE keyboard library is already in the sketch folder.
3. Open `firmware/esp32_macro_controller/esp32_macro_controller.ino`.
4. Select `Tools -> Board -> ESP32 Dev Module` and `Tools -> Partition Scheme -> Huge APP`.
5. Select the COM port and click **Upload**. If it says `Connecting....` and stops there, hold the `BOOT` (`FLASH`) button until the upload starts.

#### Option B: Using PlatformIO
```bash
cd firmware/esp32_macro_controller
pio run --target upload
```
`platformio.ini` uses the community platform build with Arduino core 3.x, which the BLE keyboard code needs.

---

### Part 3: Compiling C# Focus Guard (`FocusMonitor.exe`)

The binary `client/electron/bin/FocusMonitor.exe` is pre-compiled and ready for use. If you modify `client/electron/bin/FocusMonitor.cs`, recompile it using the built-in Windows .NET C# compiler:

```powershell
& "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /target:winexe /out:client\electron\bin\FocusMonitor.exe client\electron\bin\FocusMonitor.cs
```

*(Note: Ensure `FocusMonitor.exe` is not currently running before recompiling).*

---

## 📡 Serial Communication Protocol

The Electron client and ESP32 communicate over USB Serial at **115200 baud** using a deterministic line-based protocol:

Every line is `HEADER:PAYLOAD` and ends with a newline.

| App to board | Meaning |
| :--- | :--- |
| `SYNC:{json}` | Loads a macro and saves it to flash. Refused with `ERR:BUSY` while a macro runs. |
| `CMD:RUN` / `CMD:STOP` | Starts from step 1 / stops and releases all keys. |
| `CMD:PAUSE` / `CMD:RESUME` | Pauses / continues. Held keys are released and pressed again. |
| `CMD:UNSTICK` | Releases all keys. |
| `CMD:STATUS` / `CMD:INFO` | Asks for one `STAT` / `INFO` line. |
| `PING:HEARTBEAT` | Must arrive at least every 2 seconds, otherwise the board stops the macro. |

| Board to app | Meaning |
| :--- | :--- |
| `STAT:{"st":"run","step":1,"total":5,"loop":0,"target":0,"j_ms":50,"ble":1}` | Status, once a second and on every change. |
| `INFO:{"fw":"2.1.0","maxSteps":128,"rx":8192}` | Firmware version and limits. |
| `ACK:<name>_OK` / `ACK:PONG` | The command worked. |
| `ERR:<code>` | It did not, for example `EMPTY_PROFILE`, `BLE_NOT_CONNECTED`, `RX_BUF_OVERFLOW`. |
| `WARN:HOST_TIMEOUT_IDLE` / `WARN:KILL_SWITCH` | Stopped because the app went silent / by the BOOT button. |

The `SYNC` JSON has `p` name, `m` mode (`inf`, `count`, `once`), `tl` loops, `mp` rest interval and `s` steps. A step has `a` action (`TAP`, `DOWN`, `UP`, `DELAY`), `k` key code, `d` milliseconds and `j` variation. Left-out fields mean `TAP`, `0`, `50` and `0`.

The app also works with the original 2.0 firmware, limited to 2 KB per macro.

---

## ⌨️ Global Shortcuts & Hotkeys

| Shortcut | Action | Description |
| :--- | :--- | :--- |
| **`F6`** | Toggle Run / Stop | Starts or stops the configured macro profile. |
| **`F7`** | Toggle Pause / Resume | Pauses or resumes execution mid-loop. |
| **`F8`** | Emergency Stop | Hard failsafe: immediately kills macro and releases all keys. |
| **`GPIO 0`** | Hardware Kill Switch | Physical `BOOT` button on ESP32 board for emergency stop. |
| **`Ctrl +` / `Ctrl -` / `Ctrl 0`** | Display Size | Larger, smaller, back to 120%. Only while the app is in front. |

---

## 📂 Project Directory Structure

```
Macro Control Center/
├── client/                               # Electron + Vite React App
│   ├── electron/
│   │   ├── assets/                       # App icons (.ico, .png)
│   │   ├── bin/
│   │   │   ├── FocusMonitor.cs           # C# Win32 Foreground Hook Source
│   │   │   └── FocusMonitor.exe          # Compiled binary
│   │   ├── main.cjs                      # Electron Main Process & IPC handlers
│   │   ├── serial.cjs                    # COM port connection
│   │   ├── store.cjs                     # Saved macros and settings
│   │   └── preload.cjs                   # Secure Context Isolation Bridge
│   ├── public/
│   │   ├── favicon.ico                   # Web favicon
│   │   └── icon.png                      # Web app icon
│   ├── src/
│   │   ├── components/                   # React Components (RunView, MacroEditor, SettingsView, RunBar, OverlayHUD)
│   │   ├── services/                     # SerialManager, FocusGuard, KeyCatalog, Storage, display size
│   │   ├── App.jsx                       # Main App Shell & State Router
│   │   └── index.css                     # Colors and styles
│   ├── scripts/ensure-electron.cjs       # Repairs an incomplete Electron install
│   ├── tests/                            # Unit tests (npm test)
│   ├── index.html                        # Web Entry Point
│   ├── package.json                      # Client Scripts & Dependencies
│   └── vite.config.mjs                   # Vite Bundler Configuration
├── firmware/
│   └── esp32_macro_controller/           # ESP32 C++ Source Files
│       ├── esp32_macro_controller.ino    # Main FreeRTOS Setup & Loop
│       ├── BleKeyboard.cpp / .h          # Spoofed Logitech BLE HID Implementation
│       ├── macro_engine.h                # Step Engine & RNG Jitter Calculator
│       ├── serial_handler.h              # Serial Packet Parser & Dispatcher
│       ├── platformio.ini                # PlatformIO Configuration
│       └── README.md                     # Firmware Architecture Notes
├── package.json                          # Root Automation Scripts
└── README.md                             # Complete Project Documentation
```

---

## ⚖️ License & Disclaimer

This project is intended strictly for educational, research, and ergonomic hardware automation purposes. Use of automation tools in online multiplayer games may violate the Terms of Service (ToS) of certain publishers. Publishers can detect macros and ban accounts or hardware, and nothing in this project prevents that. The authors assume no liability for misuse.
# Macro-Control-Center
