# Macro Control Center 2.15
> **Keyboard and mouse automation, through an ESP32 over Bluetooth or without any board**

---

## ⚡ Overview

**Macro Control Center** records, edits and runs keyboard and mouse macros. They run on a separate ESP32 board, or without one in three other [modes](#-four-modes). **Flows** go one step further: they look for pictures, bars and positions on the screen and then click, type, run a macro, or control something live. An AI on the same PC can help to build them.

> **Online games:** many of them ban accounts that use macros, and running the macro on separate hardware does not prevent that. Anti-cheat software can also judge how the input behaves, not only which programs are running. Do not use this in games that forbid macros.

### 🎛️ Four Modes
Choose one in *Settings*. The same macros and flows work in all of them. A flow can also have a mode of its own, which counts while that flow is the chosen one. The mode in use is shown next to *Start*.

| Mode | For | Board | Your own mouse |
| :--- | :--- | :--- | :--- |
| **ESP32 board** | Windows programs and games. The board is a Bluetooth keyboard and mouse. | yes | is moved |
| **This PC** | Most Windows programs. Windows itself presses the keys (`SendInput`). Some games do not accept it. | no | is moved |
| **In the background** | One chosen window, even while another one covers it. Many programs accept it, most games do not. | no | stays free |
| **MuMu player** | Apps in the MuMu Android player, even while it is covered or minimized. | no | stays free |

In the last two modes a second mouse pointer shows where the app is working.

- **In the background**: *Settings* has *Try a click* and *Try a key*, which show whether the chosen window reacts. The window must not be minimized. Programs built on Chromium (Chrome, Discord, many others) take clicks and keys while covered, but scroll only while they are not covered.
- **MuMu player**: Capture the pictures of a flow in this mode, from the player itself. Android only knows taps, so there is no right or middle click. `Esc` is the *Back* button, and the wheel is a swipe. Tested with MuMuPlayer 6.8 (Android 15).
- **Programs that run as administrator** accept nothing from *This PC* and *In the background*, unless the app runs as administrator too.
- **Without a board there is no `BOOT` button.** `F8` and *Stop* work in every mode, and everything is released within about 2 seconds when the app hangs or closes.
- **The three modes without a board refuse well-known competitive online games**, on Windows and in MuMu. That list is not complete, so the warning above still applies. Windows marks these keys and clicks as coming from a program, and the app does not hide that.

### 🔌 Why a Separate Board?
- **Nothing to Install**: The PC that gets the keys sees a standard Bluetooth keyboard and mouse, so it needs no extra software or drivers.
- **Steady Timing**: The board times every step of a keyboard macro itself, so a busy PC does not slow it down. Macros with mouse steps are played by the app.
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

### 1. Hardware Firmware, only for the ESP32 board mode (`firmware/esp32_macro_controller`)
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
- **Four pages**: *Run* lists all macros and flows, and the one you choose there is what *Start* and `F6` run. *Macro* and *Flow* only build them (*Use this macro* / *Use this flow* chooses one from there), *Settings* holds the rest.
- **One choice for every page**: Start, Pause and Stop stay at the bottom of every page and always show the chosen macro or flow. The app remembers it for the next start.
- **Mouse Steps**: *+ Mouse* on the Macro page adds clicks (left, right, middle), wheel scrolling and *Go to a spot on the screen*. A mouse button can also be held and released like a key. To choose a spot, press *Choose a spot* and put the mouse there: the app takes the place after 5 seconds, in any window.
  - The board can only store keys, so the app plays these macros itself and has to stay open. Nothing is written to the board, and a board needs firmware 2.2.0.
  - The macro waits while this app is in front or under the mouse, so it never clicks its own buttons. In front of a well-known competitive online game it ends.
  - A spot is a place on the screen, not in a window. If the window may move, or for MuMu, use a flow.
- **Display Size**: Opens at 120%. Choose 100% to 150% in Settings, or press `Ctrl +`, `Ctrl -` and `Ctrl 0`.
- **Thai and English**: The `TH/EN` button at the top, or *Language* in Settings, switches every window at once, even while a macro runs. Key names stay in English. The app starts in English until you choose.
- **Floating Panel**: A small always-on-top panel (button next to Minimize, also shown while a macro runs) with the state, Pause and Stop.
- **Pause When You Leave the Window**: `FocusMonitor.exe` watches which window is in front. The macro pauses when you leave the chosen window and carries on when you come back.
- **Macro Editor**: Record keys (combos such as Ctrl+C are kept), turn text into key presses, undo/redo, drag to reorder, and checks for size, unknown keys and keys that are never released.
- **Run Control**: Run timer, finished loops, time left, and an optional auto-stop after a set number of minutes. The *Board log* on the Run page shows every message to and from the board.
- **Safe Data**: Macros are stored in `%APPDATA%\Macro Control Center\macro-data.json` with an automatic `.bak`. Pictures of flows are in the `images` folder next to it. Settings can back up and restore everything, pictures included.
- **Automatic Reconnect**: Reconnects and reloads the macro when the board is plugged back in, unless you pressed Disconnect.
- **Custom App Icons**: Multi-resolution Windows icon (`.ico`) and high-res asset (`.png`) for taskbar, windows, and titlebars.

### 3. Flow: act on what is on the screen
A flow is a list of blocks for one chosen window, or for the MuMu player. With the board it needs firmware 2.2.0, except for *Try without clicking*.

1. Choose the window, press *Add* and then *If a picture is there* or *Wait for a picture*.
2. Drag a frame around the button on the frozen screen. Drag a second one near it to be safer: the flow then only acts when both are there, in the same place next to each other.
3. Fill *Then* and *Otherwise* with blocks: click, hold or release a mouse button, move, drag, scroll, key, wait, run a macro, calculate, live control, loop, leave a loop, go on with the next round, run a function, alert, save the last half minute, another check, or stop.
4. Press *Test* to see what is found and how well it fits, and *Try without clicking* to go through the flow without pressing anything. Then press *Use this flow* and *Start*.

- **How it finds things**: Template matching on outlines, on this PC. Nothing is uploaded. Only numbers can be read (see *Numbers* below), there is no recognition of other text (OCR). A word works when you capture it as a picture, in any language.
- **Conditions**: Several pictures with *and* / *or*, *is there* / *is not there*, a minimum score, a search area, and an optional color check. With *looks in a row* the same answer has to come several times, so that one flicker is not taken for the real thing.
- **Loops**: A loop runs a number of times, without an end, or *until* something is true. Each loop has a number, a color and a marked end, also when loops are inside each other. *Leave loop* works like `break` in a program: it leaves the loop it is in, or an outer one that you choose, and goes on after it. *Next round* works like `continue`: it leaves out the rest of this round. *Run the whole flow* at the top is separate from these loops. The app says when blocks can never be reached.
- **Functions**: Blocks that are needed in several places are kept once, under a name, and a *Function* block runs them. A change counts everywhere.
- **Switch off**: A block can be switched off for a while instead of being deleted. What is inside it is left out too.
- **When the screen changes**: A picture that you capture from now on is also found larger or smaller when a game grows with its window. One picture can have several looks. If the display scale changed, press *Test* and click the right place once. The new look is kept next to the old one.
- **Values from the screen**: *Add a value* reads a number from 0 to 100: how full a bar is, where a color or a picture is, how much of a color there is, or where a small copy of a changing picture is (*live picture*: cut out of one place, searched in another). *Tie to a panel* makes an area move and grow with a panel of the game, at any window size. *Watch* shows what the app sees.
- **Numbers**: *A number that is written there* reads digits, such as the amount of bait. Frame them, click their color, and type once what is written there, so that the app learns how these digits look. A digit that it does not know yet is shown as `?` and can be taught later. A digit that was typed wrong is replaced when you teach it again, and the app says so. It does not guess: while it cannot read a number, the value keeps the last one, and a check with a number that was never read is not met. Small, smooth letters can need to be taught more than once. Digits that touch each other cannot be read.
- **Formulas**: Checks can use values, such as `bar < 30`. *Calculate or count* keeps numbers of its own (`count + 1`). There are `+ - * / % ^`, comparisons, `and` / `or` / `not`, `min max abs round floor ceil random clamp if`, and `seen(x)`, `age(x)`, `time`, `rounds`.
- **Wait for one of several**: The first choice that is there decides what happens. Loops can have a time limit.
- **Live control**: Looks again and again and holds or lets go of keys and mouse buttons. It never moves the mouse. *Keep on target* holds a key so that one value follows another and brakes in time, *Hold while* follows a formula, and *Let go at the right moment* releases a key when a bar gets to a level. In the background it made 30 to 40 looks a second on the PC it was tested on.
- **Alerts**: *Alert me* plays a sound and shows a text of your own in the floating panel, also over other windows. `{count}` in the text becomes the value. The app also tells you when a flow ends by itself. *Settings > Alerts* turns that and the sound off.
- **Recorded runs**: *Keep pictures* decides what stays on this PC (`recordings` folder next to the macros). *When something goes wrong* saves only how the last 30 seconds looked before an error. *Of the whole run* saves the pictures, values and keys of all of it. The block *Save the last half minute* and the key `F9` save it at any moment of a run. You can play the pictures, and read the values again with other settings. The app keeps the last 20, at most 1 GB, and those you mark.
- **Try the flow on these pictures**: Runs the whole flow as it is now on a recorded run, without the game and without pressing anything, and shows what it would press next to what was pressed then. The pictures show what the run did then. Once the flow does something else, what follows means little.
- **Past runs**: One line for each run: how long it took, what it counted, and how it ended.
- **Before each click** on a found picture it looks again, then moves the mouse and reads back where the pointer really is.
- **Ways to stop**: `F8`, *Stop*, the `BOOT` button, and the board itself after 2 seconds without the app. Each flow also has a time limit. With the board and *This PC* it waits while another window is in front.
- **If the board loses its power or Bluetooth** while it holds a key, it cannot release that key any more. The app then does it on this PC.

**Limits**
- A board must be paired with the PC the app runs on, because the app only sees the screens of that PC. The app has to stay open.
- Games in exclusive fullscreen can be captured as black. Use borderless window.
- A picture has to look much the same each time. Moving backgrounds and large changes in brightness lower the score.
- Flows refuse to run in well-known competitive online games such as Valorant. That list is not complete, so the warning at the top still applies.

### 4. Help from an AI
Off until you turn it on in *Settings*. Then an AI program on the same PC can connect to the app over the Model Context Protocol (MCP). It does not matter which company the AI is from: everything that knows MCP over HTTP and can send a header works.

1. Turn on *Let an AI on this PC help* and choose the one window it may see.
2. Press *Copy JSON* and paste it into the MCP settings of your AI program:
   ```json
   { "mcpServers": { "macro-control": { "type": "http", "url": "http://127.0.0.1:47800/mcp", "headers": { "Authorization": "Bearer <secret>" } } } }
   ```
   The address and the secret can also be copied one by one. There are shortcuts for programs that want it in another way: Claude Code (added with one press, or as a command), Antigravity (added with one press, for its app, its IDE and its command line) and Codex (lines for its `config.toml`).
3. Press *Add the skill*. It puts a short guide on how to play with this app into `.agents/skills` of your user folder, and into `.claude/skills` if you have Claude Code. Programs that know [Agent Skills](https://agentskills.io) find it there. For any other one, *Save as a file*. Programs without skills get the same text from the tool `how_to`. After an update the app tells you when that copy is from an older version, and *Update the skill* replaces it.
4. Start a new chat and tell the AI what you want. It can look at the window, build flows and macros, view recorded runs, try settings or a whole flow on old pictures, teach the app digits, and simulate live control to find better numbers.

- **It can play live or build a flow.** With `act` it does a few steps right now and gets a picture of how it looks afterwards, so it can go on step by step. An AI needs some seconds to think between two steps. A flow reacts at once, but only to what it was built for. The best way is to find the way live, then make a flow from it. While a flow runs for it, the AI gets a picture every few seconds and can stop the run when it goes wrong.
- **You allow every run that presses something**, choose its mode, and it lasts at most 60 seconds. *Allow for 1 hour* asks only once: it counts for that window and that mode, a bar shows how long it still lasts, and it ends with `F8`, with *Ask again*, or when the app closes. With the real mouse the game comes back to the front by itself after you allowed it. `F8` stops it. Every one is recorded.
- **It can ask for the real mouse.** Many games, Roblox for example, ignore what is pressed in the background. Then the AI asks for *This PC*, and you see that in the question and can choose something else. With `focus` it brings the window to the front, which presses nothing.
- It never deletes anything. A flow or macro of yours becomes a copy when the AI saves it, and nothing is loaded onto the board or flashed.
- Only this PC can connect, only with the secret, and web pages are refused. *Make a new secret* locks out everything that was connected.
- The pictures of the chosen window go to the company behind the AI. Do not choose a window with anything private.
- Well-known competitive online games are refused here too.

---

## 🚀 Prerequisites

Before building or running the project, ensure you have:
1. **Node.js**: `v20` or higher (`npm test` needs `v22+`).
2. **ESP32 Board**: ESP32-WROOM-32 or compatible development board. Not needed for the three other modes.
3. **Operating System**: Windows 10/11 (for C# Win32 Focus Guard integration).
4. **Firmware Toolchain**, only for the board: [Arduino IDE](https://www.arduino.cc/en/software) with the ESP32 core 3.x, or PlatformIO.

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

### Part 3: Compiling the C# Helpers (`FocusMonitor.exe`, `ScreenFinder.exe`, `VirtualBoard.exe`)

The programs in `client/electron/bin` are pre-compiled and ready for use. `FocusMonitor` watches which window is in front, `ScreenFinder` finds pictures for flows, and `VirtualBoard` presses keys and moves the mouse in the modes without a board. The last two share `Win.cs` (windows) and `MuMu.cs` (the MuMu player). `Eyes.cs` (values), `Digits.cs` (numbers), `Live.cs` (live control) and `Recorder.cs` belong to `ScreenFinder`. If you modify them, recompile them using the built-in Windows .NET C# compiler:

```powershell
cd client\electron\bin
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$options = "-codepage:65001", "-unsafe", "-optimize+", "-platform:x64", "-target:winexe", "-r:System.Web.Extensions.dll"
& $csc -target:winexe -out:FocusMonitor.exe FocusMonitor.cs
& $csc $options -out:ScreenFinder.exe ScreenFinder.cs Eyes.cs Digits.cs Live.cs Recorder.cs Win.cs MuMu.cs
& $csc $options -out:VirtualBoard.exe VirtualBoard.cs Win.cs MuMu.cs
```

*(Note: Close the app before recompiling, because it keeps these programs running).*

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

The app also works with the original 2.0 firmware, limited to 2 KB per macro. Flows and mouse steps need 2.2.0.

### Without a board
`VirtualBoard.exe --mode pc|window|mumu` speaks the same protocol on its standard input and output, so the rest of the app does not notice the difference. It adds two things:

| App to helper | Meaning |
| :--- | :--- |
| `AIM:{json}` | Where the keys and clicks go: `process` for a window, or `root`, `player`, `window` and `screen` for MuMu. |
| `DO:<n> MOVETO <x> <y>` | Moves the pointer straight to a place: pixels on the screen, or in the picture of the MuMu player. |
| `DO:<n> PASSBY <x> <y>` | The same for a place on the way, which may lie between two screens. |

It also releases everything and ends when its input is closed. More error codes: `BLOCKED`, `NEEDS_ADMIN`, `NO_TARGET`, `NO_WINDOW`, `MINIMIZED`, `NO_PLAYER`, `LEFT_ONLY`.

---

## ⌨️ Global Shortcuts & Hotkeys

| Shortcut | Action | Description |
| :--- | :--- | :--- |
| **`F6`** | Toggle Run / Stop | Starts or stops the macro or flow that is chosen on the *Run* page, whichever page is open. |
| **`F7`** | Toggle Pause / Resume | Pauses or resumes execution mid-loop. |
| **`F8`** | Emergency Stop | Hard failsafe: immediately stops the macro or flow and releases all keys and mouse buttons. Also works while a macro or flow holds Ctrl, Alt, Shift or Win. |
| **`F9`** | Save the Last Half Minute | Saves how the last 30 seconds looked. The app only takes this key while a flow runs. |
| **`GPIO 0`** | Hardware Kill Switch | Physical `BOOT` button on ESP32 board for emergency stop. Only in the board mode. |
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
│   │   │   ├── ScreenFinder.cs / .exe    # Finds pictures on the screen
│   │   │   ├── Eyes.cs                   # Reads bars, positions and live pictures
│   │   │   ├── Digits.cs                 # Learns and reads digits
│   │   │   ├── Live.cs                   # Live control
│   │   │   ├── Recorder.cs               # Pictures and values of a run
│   │   │   ├── VirtualBoard.cs / .exe    # Keyboard and mouse without a board
│   │   │   ├── Win.cs                    # Windows and their pictures, used by both
│   │   │   └── MuMu.cs                   # Screen and touch of the MuMu player, used by both
│   │   ├── main.cjs                      # Electron Main Process & IPC handlers
│   │   ├── serial.cjs                    # COM port connection
│   │   ├── virtual.cjs                   # Runs VirtualBoard.exe in place of the board
│   │   ├── mumu.cjs                      # Finds the MuMu players and the app in front
│   │   ├── finder.cjs                    # Pictures of flows and ScreenFinder.exe
│   │   ├── recordings.cjs                # Recorded runs on disk
│   │   ├── mcp.cjs / mcpTools.cjs        # The door for an AI, and what it is told (claude.cjs and antigravity.cjs: the shortcuts for those programs, skill.cjs and skill/SKILL.md: how to play)
│   │   ├── language.cjs                  # Thai or English for the texts of this side
│   │   ├── stopKeys.cjs                  # F8 together with Ctrl, Alt, Shift and Win
│   │   ├── picker.html                   # Frozen screen to capture, test and choose on
│   │   ├── store.cjs                     # Saved macros and settings
│   │   └── preload.cjs                   # Secure Context Isolation Bridge
│   ├── locales/th.json                   # Every text in Thai. The English text is the key
│   ├── public/
│   │   ├── favicon.ico                   # Web favicon
│   │   └── icon.png                      # Web app icon
│   ├── src/
│   │   ├── components/                   # React Components (RunView, MacroEditor, FlowView, SettingsView, RunBar, OverlayHUD)
│   │   ├── services/                     # SerialManager, input modes, FocusGuard, flow model and runner, trying a flow on a recording, past runs, alerts, formulas, AI tools, simulator, KeyCatalog, Storage, language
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
