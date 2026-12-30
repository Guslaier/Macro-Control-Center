#ifndef CONFIG_H
#define CONFIG_H

#include <Arduino.h>

#define FIRMWARE_VERSION      "2.2.0"

// Hardware Pin Definitions
#define PIN_KILL_SWITCH       0     // ESP32 BOOT button (Active LOW)
#define PIN_STATUS_LED        2     // Onboard LED (Active HIGH): on = running, blinking = paused

// Serial Communication Settings
#define SERIAL_BAUD_RATE      115200
#define SERIAL_RX_BUFFER_SIZE 8192  // Longest accepted line. 128 steps need about 6 KB
#define SERIAL_DRIVER_BUFFER  1024  // Driver RX/TX buffers, so no line is lost while a macro is being saved
#define SERIAL_TX_INTERVAL_MS 1000  // Telemetry broadcast interval

// Host Communication Watchdog (Auto-fallback to IDLE if App dies or disconnects)
#define HOST_WATCHDOG_TIMEOUT_MS 2000 // Return to IDLE if no App heartbeat within 2s

// Macro Limitations
#define MAX_MACRO_STEPS       128
#define MAX_PROFILE_NAME_LEN  32

// Live commands (used by flows): the largest mouse movement and scroll in one command
#define MAX_LIVE_MOVE         4000
#define MAX_LIVE_SCROLL       50

// BLE HID Spoofing Defaults (Mimic standard market wireless keyboards)
#define DEFAULT_DEVICE_NAME   "Logitech MX Keys Wireless"
#define DEFAULT_MANUFACTURER  "Logitech Inc."
#define DEFAULT_VENDOR_ID     0x046D // Logitech USB/BLE VID
#define DEFAULT_PRODUCT_ID    0xB35B // Wireless Keyboard PID
#define DEFAULT_VERSION_NUM   0x0119 // Firmware Revision
#define DEFAULT_BATTERY_LEVEL 95

// Task Scheduling (FreeRTOS)
#define SERIAL_TASK_CORE      0
#define MACRO_TASK_CORE       1
#define SERIAL_TASK_STACK     8192  // SYNC keeps a whole MacroProfile (1 KB) on the stack
#define MACRO_TASK_STACK      4096
#define SERIAL_TASK_PRIORITY  2
#define MACRO_TASK_PRIORITY   1

#endif // CONFIG_H
