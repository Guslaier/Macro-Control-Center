#ifndef PROTOCOL_H
#define PROTOCOL_H

#include <Arduino.h>
#include "config.h"

// Macro Step Action Types
enum ActionType {
    ACTION_TAP = 0,
    ACTION_DOWN,
    ACTION_UP,
    ACTION_DELAY
};

// Loop Modes
enum LoopMode {
    LOOP_ONCE = 0,
    LOOP_COUNT,
    LOOP_INFINITE
};

// Execution State
enum SystemState {
    STATE_IDLE = 0,
    STATE_RUNNING,
    STATE_PAUSED,
    STATE_STOPPED,
    STATE_LIVE              // The app sends every key press and mouse action itself (flows)
};

// Single Macro Step
struct MacroStep {
    uint8_t action;         // ActionType (TAP, DOWN, UP, DELAY)
    uint16_t keyCode;       // HID key code or ASCII character
    uint16_t baseDuration;  // Base time in milliseconds
    uint16_t jitter;        // Max jitter (±ms)
};

// Complete Macro Profile (Stored in RAM)
struct MacroProfile {
    char name[MAX_PROFILE_NAME_LEN];
    uint8_t loopMode;             // LoopMode
    uint32_t targetLoops;         // Target loop count when LOOP_COUNT
    uint16_t microPauseInterval;  // Insert micro-pause every N loops (0 = disabled)
    uint16_t stepCount;           // Number of steps loaded
    MacroStep steps[MAX_MACRO_STEPS];
};

// Real-time Telemetry Status
struct TelemetryStatus {
    uint8_t state;                // SystemState
    uint16_t currentStep;         // Current step index (0-based)
    uint16_t totalSteps;          // Total steps
    uint32_t currentLoop;         // Current loop count
    uint32_t targetLoops;         // Target loops
    int32_t lastJitterMs;         // Last applied delay with jitter
    bool bleConnected;            // BLE status
};

// Dual-Core Cross-Thread Host Watchdog State
extern volatile uint32_t g_lastHostHeartbeatMs;
extern volatile bool g_hostConnected;

// Set by the BOOT button interrupt, handled by the serial task
extern volatile bool g_killRequested;

inline bool isHostAlive() {
    if (!g_hostConnected) return false;
    // Read the timestamp before the clock. The other way round, a heartbeat arriving in between
    // makes the difference negative (a huge unsigned number) and stops the macro for no reason.
    uint32_t last = g_lastHostHeartbeatMs;
    return millis() - last <= HOST_WATCHDOG_TIMEOUT_MS;
}

#endif // PROTOCOL_H
