# Macro Control Center 2.3
> **Keyboard and mouse automation that runs through an ESP32 and arrives over Bluetooth**

---

## ⚡ Overview

**Macro Control Center** records, edits and runs keyboard macros. The macro itself runs on a separate ESP32 board, not on the PC that gets the keys. **Flows** go one step further: they look for a picture on the screen and then click, type or run a macro.

> **Online games:** many of them ban accounts that use macros, and running the macro on separate hardware does not prevent that. Anti-cheat software can also judge how the input behaves, not only which programs are running. Do not use this in games that forbid macros.

Unlike conventional software macro utilities (e.g. AutoHotkey, Razer Synapse, Logitech G Hub) which inject code, hook system APIs, or emulate inputs at the OS driver level, this system offloads execution to an **ESP32 microcontroller** operating as an isolated **Hardware BLE HID Keyboard and Mouse**.

### 🔌 Why a Separate Board?
- **Nothing to Install**: The PC that gets the keys sees a standard Bluetooth keyboard and mouse, so it needs no extra software or drivers.
- **Steady Timing**: The board times every step itself, so a busy PC does not slow the macro down.
- **Bluetooth Name**: The board appears as **Logitech MX Keys Wireless** (Vendor ID `0x046D`, Product ID `0xB35B`). It is not a Logitech product and has no connection with Logitech.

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
|                          TARGET PC                          |
|   Appears as: "Logitech MX Keys Wireless"                   |
|   Needs no extra software                                   |
+-------------------------------------------------------------+
```

---

## 📦 System Architecture & Features

### 1. Hardware Firmware (`firmware/esp32_macro_controller`)
- **FreeRTOS Dual-Core Architecture**:
  - `TaskSerial` (Core 0, Priority 2): Non-blocking serial packet parser (`[HEADER]:[PAYLOAD]\n`) & telemetry loop.
  - `TaskMacro` (Core 1, Priority 1): Real-time macro execution engine. Uses 10ms interruptible delay slices for instant stop/pause response.
- **Timing Variation**:
  - Keystroke press and delay duration randomized via hardware RNG (`esp_random()`).
  - Configurable micro-pauses (1-3s random delay every N loops).
- **Memory Wear Protection**:
  - Runtime execution reads exclusively from high-speed RAM.
  - Non-volatile storage (`Preferences`) is written only when an explicit `SYNC` command is issued.
- **Hardware Fail-safes**:
  - Physical Kill Switch on GPIO 0 (`BOOT` button) with hardware debouncing.
  - BLE Disconnection Watchdog: Automatically halts macro and clears all pressed keys if BLE connection is lost.

### 2. Client Desktop Application (`client/`)
- **Four pages**: *Run* shows the selected macro as a row of keycaps and lists all macros, *Edit* changes them, *Flow* builds flows, *Settings* holds the rest. Start, Pause and Stop stay at the bottom of every page.
- **Display Size**: Opens at 120%. Choose 100% to 150% in Settings, or press `Ctrl +`, `Ctrl -` and `Ctrl 0`.
- **Floating Panel**: A small always-on-top panel (button next to Minimize, also shown while a macro runs) with the state, Pause and Stop.
- **Pause When You Leave the Window**: `FocusMonitor.exe` watches which window is in front. The macro pauses when you leave the chosen window and carries on when you come back.
- **Macro Editor**: Record keys (combos such as Ctrl+C are kept), turn text into key presses, undo/redo, drag to reorder, and checks for size, unknown keys and keys that are never released.
- **Run Control**: Run timer, finished loops, time left, and an optional auto-stop after a set number of minutes. The *Board log* on the Run page shows every message to and from the board.
- **Safe Data**: Macros are stored in `%APPDATA%\Macro Control Center\macro-data.json` with an automatic `.bak`. Pictures of flows are in the `images` folder next to it. Settings can back up and restore everything, pictures included.
- **Automatic Reconnect**: Reconnects and reloads the macro when the board is plugged back in, unless you pressed Disconnect.
- **Custom App Icons**: Multi-resolution Windows icon (`.ico`) and high-res asset (`.png`) for taskbar, windows, and titlebars.

### 3. Flow: act on what is on the screen
A flow is a list of blocks for one chosen window. It needs firmware 2.2.0, except for *Try without clicking*.

1. Choose the window, press *Add* and then *If a picture is there* or *Wait for a picture*.
2. Drag a frame around the button on the frozen screen. Drag a second one near it to be safer: the flow then only acts when both are there, in the same place next to each other.
3. Fill *Then* and *Otherwise* with blocks: click, move, drag, scroll, key, wait, run a macro, repeat, another picture, or stop.
4. Press *Test* to see what is found and how well it fits, and *Try without clicking* to go through the flow without pressing anything. Then press *Start*.

- **How it finds things**: Template matching on outlines, on this PC. There is no text recognition (OCR) and nothing is uploaded. A word works when you capture it as a picture, in any language.
- **Conditions**: Several pictures with *and* / *or*, *is there* / *is not there*, a minimum score, a search area, and an optional color check.
- **When the screen changes**: One picture can have several looks. If the display scale changed, press *Test* and click the right place once. The new look is kept next to the old one.
- **Before each click** on a found picture it looks again, then moves the mouse and reads back where the pointer really is.
- **Ways to stop**: `F8`, *Stop*, the `BOOT` button, and the board itself after 2 seconds without the app. Each flow also has a time limit, and it waits while another window is in front.
- **If the board loses its power or Bluetooth** while it holds a key, it cannot release that key any more. The app then does it on this PC.

**Limits**
- The board must be paired with the PC the app runs on, because the app only sees the screens of that PC. The app has to stay open.
- Games in exclusive fullscreen can be captured as black. Use borderless window.
- A picture has to look much the same each time. Moving backgrounds and large changes in brightness lower the score.
- Flows refuse to run in well-known competitive online games such as Valorant. That list is not complete, so the warning at the top still applies.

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

**Coming from firmware 2.1.0 or older:** remove the board in the Bluetooth settings of Windows and pair it again. Otherwise Windows keeps treating it as a keyboard without a mouse. The macro saved on the board stays.

#### Option B: Using PlatformIO
```bash
cd firmware/esp32_macro_controller
pio run --target upload
```
`platformio.ini` uses the community platform build with Arduino core 3.x, which the BLE keyboard code needs.

---

### Part 3: Compiling the C# Helpers (`FocusMonitor.exe`, `ScreenFinder.exe`)

Both programs in `client/electron/bin` are pre-compiled and ready for use. If you modify `FocusMonitor.cs` (which window is in front) or `ScreenFinder.cs` (finds pictures for flows), recompile it using the built-in Windows .NET C# compiler:

```powershell
& "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /target:winexe /out:client\electron\bin\FocusMonitor.exe client\electron\bin\FocusMonitor.cs
& "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe" -codepage:65001 -unsafe -optimize+ -platform:x64 -target:winexe -r:System.Web.Extensions.dll -out:client\electron\bin\ScreenFinder.exe client\electron\bin\ScreenFinder.cs
```

*(Note: Close the app before recompiling, because it keeps both programs running).*

---

## 📡 Serial Communication Protocol

The Electron client and ESP32 communicate over USB Serial at **115200 baud** using a deterministic line-based protocol:

Every line is `HEADER:PAYLOAD` and ends with a newline.

Keep the DTR and RTS lines off when you open the port with another program. On boards with a USB chip, DTR holds down the line of the `BOOT` button, and then the board cannot notice that button any more.

| App to board | Meaning |
| :--- | :--- |
| `SYNC:{json}` | Loads a macro and saves it to flash. Refused with `ERR:BUSY` while a macro runs. |
| `CMD:RUN` / `CMD:STOP` | Starts from step 1 / stops and releases all keys. |
| `CMD:PAUSE` / `CMD:RESUME` | Pauses / continues. Held keys are released and pressed again. |
| `CMD:UNSTICK` | Releases all keys and mouse buttons. |
| `CMD:LIVE` | Starts live mode, used by flows. Nothing is written to flash. `CMD:STOP` ends it. |
| `DO:<n> <action> [a] [b]` | One live action with the running number `n`: `KDOWN` / `KUP` key code, `MOVE` x y (relative, up to ±4000), `MDOWN` / `MUP` button (1 left, 2 right, 4 middle), `WHEEL` steps (up to ±50). |
| `CMD:STATUS` / `CMD:INFO` | Asks for one `STAT` / `INFO` line. |
| `PING:HEARTBEAT` | Must arrive at least every 2 seconds, otherwise the board stops the macro or live mode. |

| Board to app | Meaning |
| :--- | :--- |
| `STAT:{"st":"run","step":1,"total":5,"loop":0,"target":0,"j_ms":50,"ble":1}` | Status, once a second and on every change. `st` is `idle`, `run`, `pause`, `stop` or `live`. |
| `INFO:{"fw":"2.2.0","maxSteps":128,"rx":8192,"live":1}` | Firmware version and limits. `live` is there when the board can run flows. |
| `DONE:<n>` / `FAIL:<n> <reason>` | Live action `n` was carried out / was not, for example `NOT_LIVE` or `BLE_NOT_CONNECTED`. |
| `ACK:<name>_OK` / `ACK:PONG` | The command worked. |
| `ERR:<code>` | It did not, for example `EMPTY_PROFILE`, `BLE_NOT_CONNECTED`, `RX_BUF_OVERFLOW`. |
| `WARN:HOST_TIMEOUT_IDLE` / `WARN:KILL_SWITCH` | Stopped because the app went silent / by the BOOT button. |

The `SYNC` JSON has `p` name, `m` mode (`inf`, `count`, `once`), `tl` loops, `mp` rest interval and `s` steps. A step has `a` action (`TAP`, `DOWN`, `UP`, `DELAY`), `k` key code, `d` milliseconds and `j` variation. Left-out fields mean `TAP`, `0`, `50` and `0`.

The app also works with the original 2.0 firmware, limited to 2 KB per macro. Flows need 2.2.0.

---

## ⌨️ Global Shortcuts & Hotkeys

| Shortcut | Action | Description |
| :--- | :--- | :--- |
| **`F6`** | Toggle Run / Stop | Starts or stops the selected macro. On the *Flow* page it starts or stops the flow. |
| **`F7`** | Toggle Pause / Resume | Pauses or resumes execution mid-loop. |
| **`F8`** | Emergency Stop | Hard failsafe: immediately stops the macro or flow and releases all keys and mouse buttons. Also works while the board holds Ctrl, Alt, Shift or Win. |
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
│   │   │   ├── FocusMonitor.exe          # Compiled binary
│   │   │   ├── ScreenFinder.cs           # Finds pictures on the screen
│   │   │   └── ScreenFinder.exe          # Compiled binary
│   │   ├── main.cjs                      # Electron Main Process & IPC handlers
│   │   ├── serial.cjs                    # COM port connection
│   │   ├── finder.cjs                    # Pictures of flows and ScreenFinder.exe
│   │   ├── stopKeys.cjs                  # F8 together with Ctrl, Alt, Shift and Win
│   │   ├── picker.html                   # Frozen screen to capture, test and choose on
│   │   ├── store.cjs                     # Saved macros and settings
│   │   └── preload.cjs                   # Secure Context Isolation Bridge
│   ├── public/
│   │   ├── favicon.ico                   # Web favicon
│   │   └── icon.png                      # Web app icon
│   ├── src/
│   │   ├── components/                   # React Components (RunView, MacroEditor, FlowView, SettingsView, RunBar, OverlayHUD)
│   │   ├── services/                     # SerialManager, FocusGuard, flow model and runner, KeyCatalog, Storage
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
│       ├── BleKeyboard.cpp / .h          # Bluetooth keyboard and mouse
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
