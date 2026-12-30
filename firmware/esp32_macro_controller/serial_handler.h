#ifndef SERIAL_HANDLER_H
#define SERIAL_HANDLER_H

#include <Arduino.h>
#include <ArduinoJson.h>
#include "config.h"
#include "protocol.h"
#include "macro_engine.h"

class SerialHandler {
private:
    char rxBuffer[SERIAL_RX_BUFFER_SIZE];
    size_t rxIndex;
    bool isDiscardingLine;
    uint32_t lastTelemetryTime;
    uint8_t lastReportedState;

    void sendPacket(const char* header, const char* payload) {
        // Never block when nothing is reading the port, and never send half a line
        size_t needed = strlen(header) + strlen(payload) + 3; // ':' and CR LF
        if ((size_t)Serial.availableForWrite() < needed) return;
        Serial.print(header);
        Serial.print(":");
        Serial.println(payload);
    }

    // error is NULL when the command worked
    void reply(const char* error, const char* success) {
        if (error) sendPacket("ERR", error);
        else sendPacket("ACK", success);
    }

    void handleCommand(const char* payload) {
        if (strcmp(payload, "RUN") == 0) {
            reply(macroEngine.start(), "RUN_OK");
        } else if (strcmp(payload, "LIVE") == 0) {
            reply(macroEngine.startLive(), "LIVE_OK");
        } else if (strcmp(payload, "STOP") == 0) {
            macroEngine.stop();
            sendPacket("ACK", "STOP_OK");
        } else if (strcmp(payload, "PAUSE") == 0) {
            reply(macroEngine.pause(), "PAUSE_OK");
        } else if (strcmp(payload, "RESUME") == 0) {
            reply(macroEngine.resume(), "RESUME_OK");
        } else if (strcmp(payload, "STATUS") == 0) {
            broadcastTelemetry(true);
        } else if (strcmp(payload, "INFO") == 0) {
            char buffer[96];
            snprintf(buffer, sizeof(buffer), "{\"fw\":\"%s\",\"maxSteps\":%d,\"rx\":%d,\"live\":1}",
                FIRMWARE_VERSION, MAX_MACRO_STEPS, SERIAL_RX_BUFFER_SIZE);
            sendPacket("INFO", buffer);
        } else if (strcmp(payload, "UNSTICK") == 0 || strcmp(payload, "RELEASE") == 0) {
            macroEngine.releaseAllKeys();
            sendPacket("ACK", "UNSTICK_OK");
        } else {
            sendPacket("ERR", "UNKNOWN_CMD");
        }
    }

    // "<number> <action> [a] [b]". Answered with DONE:<number>, or FAIL:<number> <reason>.
    void handleLive(const char* payload) {
        unsigned long number = 0;
        char verb[8] = "";
        long a = 0, b = 0;
        if (sscanf(payload, "%lu %7s %ld %ld", &number, verb, &a, &b) < 2) {
            sendPacket("ERR", "MALFORMED_PACKET");
            return;
        }
        const char* error = macroEngine.live(verb, a, b);
        char answer[48];
        if (error) snprintf(answer, sizeof(answer), "%lu %s", number, error);
        else snprintf(answer, sizeof(answer), "%lu", number);
        sendPacket(error ? "FAIL" : "DONE", answer);
    }

    void handleSync(const char* jsonPayload) {
        // Allocate JSON buffer
        JsonDocument doc;
        DeserializationError error = deserializeJson(doc, jsonPayload);

        if (error) {
            sendPacket("ERR", "INVALID_JSON");
            return;
        }

        MacroProfile newProf;
        memset(&newProf, 0, sizeof(MacroProfile));

        const char* pName = doc["p"] | "Profile";
        strncpy(newProf.name, pName, MAX_PROFILE_NAME_LEN - 1);

        const char* modeStr = doc["m"] | "inf";
        if (strcmp(modeStr, "once") == 0) {
            newProf.loopMode = LOOP_ONCE;
        } else if (strcmp(modeStr, "count") == 0) {
            newProf.loopMode = LOOP_COUNT;
            newProf.targetLoops = doc["tl"] | 1;
        } else {
            newProf.loopMode = LOOP_INFINITE;
        }

        newProf.microPauseInterval = doc["mp"] | 0;

        JsonArray stepsArray = doc["s"].as<JsonArray>();
        if (stepsArray.isNull() || stepsArray.size() == 0) {
            sendPacket("ERR", "EMPTY_STEPS");
            return;
        }

        if (stepsArray.size() > MAX_MACRO_STEPS) {
            sendPacket("ERR", "MAX_STEPS_EXCEEDED");
            return;
        }

        uint16_t idx = 0;
        for (JsonObject s : stepsArray) {
            const char* act = s["a"] | "TAP";
            if (strcmp(act, "TAP") == 0) {
                newProf.steps[idx].action = ACTION_TAP;
            } else if (strcmp(act, "DOWN") == 0) {
                newProf.steps[idx].action = ACTION_DOWN;
            } else if (strcmp(act, "UP") == 0) {
                newProf.steps[idx].action = ACTION_UP;
            } else if (strcmp(act, "DELAY") == 0) {
                newProf.steps[idx].action = ACTION_DELAY;
            } else {
                newProf.steps[idx].action = ACTION_TAP;
            }

            // Key code: can be int code or char
            if (s["k"].is<uint16_t>()) {
                newProf.steps[idx].keyCode = s["k"].as<uint16_t>();
            } else if (s["k"].is<const char*>()) {
                const char* kStr = s["k"].as<const char*>();
                newProf.steps[idx].keyCode = (uint16_t)kStr[0];
            } else {
                newProf.steps[idx].keyCode = 0;
            }

            newProf.steps[idx].baseDuration = s["d"] | 50;
            newProf.steps[idx].jitter = s["j"] | 0;
            idx++;
        }
        newProf.stepCount = idx;

        reply(macroEngine.saveProfile(newProf), "SYNC_OK");
    }

    void processLine(char* line) {
        // Strip trailing CR/LF
        size_t len = strlen(line);
        while (len > 0 && (line[len - 1] == '\r' || line[len - 1] == '\n')) {
            line[len - 1] = '\0';
            len--;
        }

        if (len == 0) return;

        // The app is alive. The timestamp goes first, see isHostAlive()
        g_lastHostHeartbeatMs = millis();
        g_hostConnected = true;

        char* separator = strchr(line, ':');
        if (!separator) {
            sendPacket("ERR", "MALFORMED_PACKET");
            return;
        }

        *separator = '\0';
        char* header = line;
        char* payload = separator + 1;

        if (strcmp(header, "CMD") == 0) {
            handleCommand(payload);
        } else if (strcmp(header, "DO") == 0) {
            handleLive(payload);
        } else if (strcmp(header, "SYNC") == 0) {
            handleSync(payload);
        } else if (strcmp(header, "PING") == 0) {
            sendPacket("ACK", "PONG");
        } else {
            sendPacket("ERR", "UNKNOWN_HEADER");
        }
    }

public:
    SerialHandler() : rxIndex(0), isDiscardingLine(false), lastTelemetryTime(0), lastReportedState(STATE_IDLE) {}

    // The app went silent: stop a running or paused macro
    void checkWatchdog() {
        if (!g_hostConnected || isHostAlive()) return;
        g_hostConnected = false;
        if (macroEngine.getState() != STATE_IDLE) {
            macroEngine.fallbackToIdle();
            sendPacket("WARN", "HOST_TIMEOUT_IDLE");
        }
    }

    // The BOOT button. Its interrupt only sets a flag, because Bluetooth must not be used there.
    void checkKillSwitch() {
        if (!g_killRequested) return;
        bool wasStopped = macroEngine.getState() == STATE_STOPPED;
        macroEngine.stop();
        g_killRequested = false;
        if (!wasStopped) sendPacket("WARN", "KILL_SWITCH"); // a bouncing button reports once
    }

    void updateStatusLed() {
        uint8_t state = macroEngine.getState();
        bool isOn = state == STATE_RUNNING || state == STATE_LIVE || (state == STATE_PAUSED && (millis() / 250) % 2 == 0);
        digitalWrite(PIN_STATUS_LED, isOn ? HIGH : LOW);
    }

    void begin() {
        // Must be set before begin()
        Serial.setRxBufferSize(SERIAL_DRIVER_BUFFER);
        Serial.setTxBufferSize(SERIAL_DRIVER_BUFFER);
        Serial.begin(SERIAL_BAUD_RATE);
    }

    void broadcastTelemetry(bool force = false) {
        uint32_t now = millis();
        TelemetryStatus telem = macroEngine.getTelemetry();

        // Broadcast if 1s elapsed or if state changed
        if (force || (now - lastTelemetryTime >= SERIAL_TX_INTERVAL_MS) || (telem.state != lastReportedState)) {
            lastTelemetryTime = now;
            lastReportedState = telem.state;

            const char* stateStr = "idle";
            if (telem.state == STATE_RUNNING) stateStr = "run";
            else if (telem.state == STATE_PAUSED) stateStr = "pause";
            else if (telem.state == STATE_STOPPED) stateStr = "stop";
            else if (telem.state == STATE_LIVE) stateStr = "live";

            char buffer[256];
            snprintf(buffer, sizeof(buffer),
                "{\"st\":\"%s\",\"step\":%u,\"total\":%u,\"loop\":%lu,\"target\":%lu,\"j_ms\":%ld,\"ble\":%d}",
                stateStr,
                telem.currentStep + 1,
                telem.totalSteps,
                (unsigned long)telem.currentLoop,
                (unsigned long)telem.targetLoops,
                (long)telem.lastJitterMs,
                telem.bleConnected ? 1 : 0
            );

            sendPacket("STAT", buffer);
        }
    }

    void handleRx() {
        while (Serial.available() > 0) {
            char c = (char)Serial.read();
            if (c == '\n') {
                if (!isDiscardingLine) {
                    rxBuffer[rxIndex] = '\0';
                    processLine(rxBuffer);
                }
                rxIndex = 0;
                isDiscardingLine = false;
            } else if (c != '\r' && !isDiscardingLine) {
                if (rxIndex < SERIAL_RX_BUFFER_SIZE - 1) {
                    rxBuffer[rxIndex++] = c;
                } else {
                    // Too long. Skip the rest of it too, or the tail would be read as a new command.
                    isDiscardingLine = true;
                    sendPacket("ERR", "RX_BUF_OVERFLOW");
                }
            }
        }
    }
};

extern SerialHandler serialHandler;

#endif // SERIAL_HANDLER_H
