#ifndef MACRO_ENGINE_H
#define MACRO_ENGINE_H

#include <Arduino.h>
#include <Preferences.h>
#include "config.h"
#include "protocol.h"
#include "ble_hid.h"

/*
 * Commands arrive on the serial task (core 0) while the macro runs on its own task (core 1).
 * Every state change and every key press or release happens under one lock. A key can therefore
 * never go down after STOP has released everything.
 */
class MacroEngine {
private:
    MacroProfile profile;
    Preferences preferences;
    SemaphoreHandle_t mutex;

    volatile uint8_t state;
    volatile uint32_t stateVersion; // goes up with every state change, so a waiting step notices even a quick stop + start
    volatile uint16_t currentStepIndex;
    volatile uint32_t currentLoopCount;
    volatile int32_t lastAppliedDelayMs;

    // Active Held Keys Tracker (Prevents ghost/stuck keys and ensures seamless Pause/Resume)
    static const uint8_t MAX_HELD_KEYS = 16;
    uint16_t activeHeldKeys[MAX_HELD_KEYS];
    uint8_t activeHeldKeyCount;

    // Recursive lock that is released at the end of the scope
    class Lock {
        SemaphoreHandle_t handle;
    public:
        explicit Lock(SemaphoreHandle_t h) : handle(h) { xSemaphoreTakeRecursive(handle, portMAX_DELAY); }
        ~Lock() { xSemaphoreGiveRecursive(handle); }
        Lock(const Lock &) = delete;
        Lock &operator=(const Lock &) = delete;
    };

    void setState(uint8_t next) {
        state = next;
        stateVersion = stateVersion + 1;
    }

    // Still the same uninterrupted run that this step started in?
    bool isSameRun(uint32_t version) const {
        return state == STATE_RUNNING && stateVersion == version && !g_killRequested;
    }

    void clearTrackedKeys() {
        activeHeldKeyCount = 0;
        memset(activeHeldKeys, 0, sizeof(activeHeldKeys));
    }

    void trackKeyDown(uint16_t key) {
        if (key == 0) return;
        for (uint8_t i = 0; i < activeHeldKeyCount; i++) {
            if (activeHeldKeys[i] == key) return;
        }
        if (activeHeldKeyCount < MAX_HELD_KEYS) {
            activeHeldKeys[activeHeldKeyCount++] = key;
        }
    }

    void trackKeyUp(uint16_t key) {
        for (uint8_t i = 0; i < activeHeldKeyCount; i++) {
            if (activeHeldKeys[i] == key) {
                for (uint8_t j = i; j < activeHeldKeyCount - 1; j++) {
                    activeHeldKeys[j] = activeHeldKeys[j + 1];
                }
                activeHeldKeyCount--;
                return;
            }
        }
    }

    void reapplyHeldKeys() {
        for (uint8_t i = 0; i < activeHeldKeyCount; i++) {
            hidController.pressKey(activeHeldKeys[i]);
            delay(4);
        }
    }

    // Waits in slices of 10ms so STOP, PAUSE, the BOOT button and a lost app take effect at once
    bool waitDelayInterruptible(uint32_t totalMs, uint32_t version) {
        uint32_t elapsed = 0;
        while (elapsed < totalMs) {
            if (!isSameRun(version)) return false;
            if (!isHostAlive()) {
                fallbackToIdle();
                return false;
            }
            uint32_t chunk = (totalMs - elapsed > 10) ? 10 : (totalMs - elapsed);
            vTaskDelay(pdMS_TO_TICKS(chunk));
            elapsed += chunk;
        }
        return isSameRun(version);
    }

    // Pseudo-random jitter generator using hardware RNG
    int32_t computeDurationWithJitter(uint16_t baseMs, uint16_t jitterMs) {
        if (jitterMs == 0) return baseMs;
        int32_t offset = (int32_t)(esp_random() % (2 * jitterMs + 1)) - (int32_t)jitterMs;
        int32_t finalDuration = (int32_t)baseMs + offset;
        return (finalDuration >= 5) ? finalDuration : 5;
    }

    static bool isValidProfile(const MacroProfile &p) {
        if (p.stepCount == 0 || p.stepCount > MAX_MACRO_STEPS || p.loopMode > LOOP_INFINITE) return false;
        if (memchr(p.name, '\0', MAX_PROFILE_NAME_LEN) == NULL) return false;
        for (uint16_t i = 0; i < p.stepCount; i++) {
            if (p.steps[i].action > ACTION_DELAY) return false;
        }
        return true;
    }

    void loadProfileFromFlash() {
        size_t readBytes = preferences.getBytes("active_prof", &profile, sizeof(MacroProfile));
        if (readBytes == sizeof(MacroProfile) && isValidProfile(profile)) return;

        memset(&profile, 0, sizeof(MacroProfile));
        strncpy(profile.name, "Default Profile", MAX_PROFILE_NAME_LEN - 1);
        profile.loopMode = LOOP_INFINITE;
    }

    void finishRun() {
        setState(STATE_IDLE);
        clearTrackedKeys();
        hidController.releaseAll();
    }

public:
    MacroEngine() : state(STATE_IDLE), stateVersion(0), currentStepIndex(0), currentLoopCount(0), lastAppliedDelayMs(0), activeHeldKeyCount(0) {
        mutex = xSemaphoreCreateRecursiveMutex();
        memset(&profile, 0, sizeof(MacroProfile));
        memset(activeHeldKeys, 0, sizeof(activeHeldKeys));
    }

    void begin() {
        Lock lock(mutex);
        preferences.begin("macro_cfg", false);
        loadProfileFromFlash();
    }

    uint8_t getState() const {
        return state;
    }

    bool isActive() const {
        return state == STATE_RUNNING || state == STATE_PAUSED || state == STATE_LIVE;
    }

    // The commands below return NULL when they worked, otherwise the error code for the app

    const char *saveProfile(const MacroProfile &newProfile) {
        Lock lock(mutex);
        if (isActive()) return "BUSY";
        // Flash wears out, so an unchanged macro is not written again
        if (memcmp(&profile, &newProfile, sizeof(MacroProfile)) == 0) return NULL;
        if (preferences.putBytes("active_prof", &newProfile, sizeof(MacroProfile)) != sizeof(MacroProfile)) {
            return "FLASH_WRITE_FAIL";
        }
        memcpy(&profile, &newProfile, sizeof(MacroProfile));
        currentStepIndex = 0;
        currentLoopCount = 0;
        return NULL;
    }

    const char *start() {
        Lock lock(mutex);
        if (state == STATE_LIVE) return "BUSY";
        if (profile.stepCount == 0) return "EMPTY_PROFILE";
        if (!isHostAlive()) return "HOST_NOT_CONNECTED";
        if (!hidController.isConnected()) return "BLE_NOT_CONNECTED";
        clearTrackedKeys();
        hidController.releaseAll();
        currentStepIndex = 0;
        currentLoopCount = 0;
        setState(STATE_RUNNING);
        return NULL;
    }

    // --- Live mode: the app decides every step ---
    // STOP, the BOOT button and the watchdog all end live mode. Commands that were still on
    // their way are then refused, so nothing is pressed after a stop.
    const char *startLive() {
        Lock lock(mutex);
        if (state == STATE_RUNNING || state == STATE_PAUSED) return "BUSY";
        if (!isHostAlive()) return "HOST_NOT_CONNECTED";
        if (!hidController.isConnected()) return "BLE_NOT_CONNECTED";
        clearTrackedKeys();
        hidController.releaseAll();
        setState(STATE_LIVE);
        return NULL;
    }

    const char *live(const char *verb, long a, long b) {
        Lock lock(mutex);
        if (state != STATE_LIVE || g_killRequested) return "NOT_LIVE";
        if (!hidController.isConnected()) {
            stop();
            return "BLE_NOT_CONNECTED";
        }
        if (strcmp(verb, "KDOWN") == 0 || strcmp(verb, "KUP") == 0) {
            if (a < 1 || a > 255) return "BAD_VALUE";
            if (verb[1] == 'D') {
                trackKeyDown((uint16_t)a);
                hidController.pressKey((uint16_t)a);
            } else {
                trackKeyUp((uint16_t)a);
                hidController.releaseKey((uint16_t)a);
            }
        } else if (strcmp(verb, "MOVE") == 0) {
            if (labs(a) > MAX_LIVE_MOVE || labs(b) > MAX_LIVE_MOVE) return "BAD_VALUE";
            hidController.moveMouse((int16_t)a, (int16_t)b);
        } else if (strcmp(verb, "MDOWN") == 0 || strcmp(verb, "MUP") == 0) {
            if (a != 1 && a != 2 && a != 4) return "BAD_VALUE";
            hidController.setMouseButton((uint8_t)a, verb[1] == 'D');
        } else if (strcmp(verb, "WHEEL") == 0) {
            if (labs(a) > MAX_LIVE_SCROLL) return "BAD_VALUE";
            hidController.scrollMouse((int8_t)a);
        } else {
            return "UNKNOWN_ACTION";
        }
        return NULL;
    }

    void stop() {
        Lock lock(mutex);
        setState(STATE_STOPPED);
        clearTrackedKeys();
        hidController.releaseAll();
    }

    const char *pause() {
        Lock lock(mutex);
        if (state != STATE_RUNNING) return "NOT_RUNNING";
        setState(STATE_PAUSED);
        // Held keys stay in the tracker so that resume can press them again
        hidController.releaseAll();
        return NULL;
    }

    const char *resume() {
        Lock lock(mutex);
        if (state != STATE_PAUSED) return "NOT_PAUSED";
        if (!isHostAlive()) {
            fallbackToIdle();
            return "HOST_NOT_CONNECTED";
        }
        if (!hidController.isConnected()) return "BLE_NOT_CONNECTED";
        reapplyHeldKeys();
        setState(STATE_RUNNING);
        return NULL;
    }

    void releaseAllKeys() {
        Lock lock(mutex);
        clearTrackedKeys();
        hidController.releaseAll();
    }

    void fallbackToIdle() {
        Lock lock(mutex);
        currentStepIndex = 0;
        currentLoopCount = 0;
        lastAppliedDelayMs = 0;
        finishRun();
    }

    TelemetryStatus getTelemetry() {
        Lock lock(mutex);
        TelemetryStatus telem;
        telem.state = state;
        telem.currentStep = currentStepIndex;
        telem.totalSteps = profile.stepCount;
        telem.currentLoop = currentLoopCount;
        telem.targetLoops = profile.targetLoops;
        telem.lastJitterMs = lastAppliedDelayMs;
        telem.bleConnected = hidController.isConnected();
        return telem;
    }

    // Runs one step. Called over and over by TaskMacro.
    void runCycle() {
        if (state != STATE_RUNNING || g_killRequested) {
            vTaskDelay(pdMS_TO_TICKS(20));
            return;
        }

        MacroStep step;
        int32_t durationMs;
        uint32_t version;
        {
            Lock lock(mutex);
            if (state != STATE_RUNNING) return;
            // The app closed or crashed: never keep typing without it
            if (!isHostAlive()) {
                fallbackToIdle();
                return;
            }
            // Bluetooth dropped: pause, and let the user resume
            if (!hidController.isConnected()) {
                pause();
                return;
            }

            version = stateVersion;
            step = profile.steps[currentStepIndex];
            durationMs = computeDurationWithJitter(step.baseDuration, step.jitter);
            if (step.action == ACTION_TAP || step.action == ACTION_DELAY) lastAppliedDelayMs = durationMs;

            if (step.action == ACTION_TAP) {
                hidController.pressKey(step.keyCode);
            } else if (step.action == ACTION_DOWN) {
                trackKeyDown(step.keyCode);
                hidController.pressKey(step.keyCode);
            } else if (step.action == ACTION_UP) {
                trackKeyUp(step.keyCode);
                hidController.releaseKey(step.keyCode);
            }
        }

        if (step.action == ACTION_TAP || step.action == ACTION_DELAY) {
            // When interrupted, whoever changed the state has already released the keys.
            // After a resume this step starts again from the beginning.
            if (!waitDelayInterruptible(durationMs, version)) return;
        }

        bool isRestDue = false;
        {
            Lock lock(mutex);
            if (!isSameRun(version)) return;
            if (step.action == ACTION_TAP) hidController.releaseKey(step.keyCode);

            currentStepIndex = currentStepIndex + 1;
            if (currentStepIndex < profile.stepCount) return;

            currentStepIndex = 0;
            currentLoopCount = currentLoopCount + 1;
            // Checked before the rest below. A pause during the rest used to add an extra loop.
            if (profile.loopMode == LOOP_ONCE ||
                (profile.loopMode == LOOP_COUNT && currentLoopCount >= profile.targetLoops)) {
                finishRun();
                return;
            }
            isRestDue = profile.microPauseInterval > 0 && (currentLoopCount % profile.microPauseInterval == 0);
        }

        if (isRestDue) {
            // Random micro pause between 1000ms and 3000ms
            uint32_t microPauseMs = 1000 + (esp_random() % 2001);
            lastAppliedDelayMs = (int32_t)microPauseMs;
            waitDelayInterruptible(microPauseMs, version);
        }
    }
};

extern MacroEngine macroEngine;

#endif // MACRO_ENGINE_H
