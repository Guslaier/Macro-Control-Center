#include <Arduino.h>
#include "config.h"
#include "protocol.h"
#include "ble_hid.h"
#include "macro_engine.h"
#include "serial_handler.h"

// Global Singletons
BleHidController hidController;
MacroEngine macroEngine;
SerialHandler serialHandler;

// Dual-Core Cross-Thread Host Watchdog State Definition
volatile uint32_t g_lastHostHeartbeatMs = 0;
volatile bool g_hostConnected = false;

// Task Handles
TaskHandle_t taskSerialHandle = NULL;
TaskHandle_t taskMacroHandle = NULL;

// Hardware kill switch. An interrupt may not wait or use Bluetooth, so it only raises a flag:
// the macro task stops pressing keys within 10ms and the serial task releases all of them.
volatile bool g_killRequested = false;

void IRAM_ATTR handleKillSwitchInterrupt() {
    g_killRequested = true;
}

// FreeRTOS Task 1: Serial RX/TX, Telemetry & Command State Machine (Core 0)
void taskSerialCode(void *pvParameters) {
    (void)pvParameters;
    for (;;) {
        serialHandler.checkKillSwitch();
        serialHandler.handleRx();
        serialHandler.checkWatchdog();
        serialHandler.broadcastTelemetry(false);
        serialHandler.updateStatusLed();
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}

// FreeRTOS Task 2: Real-time Macro & Keystroke Execution Engine (Core 1)
void taskMacroCode(void *pvParameters) {
    (void)pvParameters;
    for (;;) {
        macroEngine.runCycle();
        vTaskDelay(pdMS_TO_TICKS(5));
    }
}

void setup() {
    // 1. Initialize Serial Communication
    serialHandler.begin();

    // 2. Configure Hardware Kill Switch (GPIO 0 / BOOT button, Active LOW)
    pinMode(PIN_KILL_SWITCH, INPUT_PULLUP);
    attachInterrupt(digitalPinToInterrupt(PIN_KILL_SWITCH), handleKillSwitchInterrupt, FALLING);

    // 3. Configure Optional Status LED
    pinMode(PIN_STATUS_LED, OUTPUT);
    digitalWrite(PIN_STATUS_LED, LOW);

    // 4. Initialize Macro Engine (Loads profile from Flash into RAM)
    macroEngine.begin();

    // 5. Initialize BLE HID Keyboard with Market Device Spoofing
    hidController.begin();

    // 6. Spawn FreeRTOS Tasks with Core Pinning
    xTaskCreatePinnedToCore(
        taskSerialCode,
        "TaskSerial",
        SERIAL_TASK_STACK,
        NULL,
        SERIAL_TASK_PRIORITY,
        &taskSerialHandle,
        SERIAL_TASK_CORE
    );

    xTaskCreatePinnedToCore(
        taskMacroCode,
        "TaskMacro",
        MACRO_TASK_STACK,
        NULL,
        MACRO_TASK_PRIORITY,
        &taskMacroHandle,
        MACRO_TASK_CORE
    );
}

void loop() {
    // Main loop remains idle; FreeRTOS tasks execute concurrently on dedicated cores
    vTaskDelay(pdMS_TO_TICKS(1000));
}
