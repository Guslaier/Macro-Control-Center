#ifndef BLE_HID_H
#define BLE_HID_H

#include <Arduino.h>
#include <BleKeyboard.h>
#include "config.h"

class BleHidController {
private:
    BleKeyboard bleKeyboard;

public:
    BleHidController() : bleKeyboard(
        DEFAULT_DEVICE_NAME,
        DEFAULT_MANUFACTURER,
        DEFAULT_BATTERY_LEVEL
    ) {}

    void begin() {
        // Set hardware spoofing parameters (Vendor ID & Product ID)
        bleKeyboard.set_vendor_id(DEFAULT_VENDOR_ID);
        bleKeyboard.set_product_id(DEFAULT_PRODUCT_ID);
        bleKeyboard.set_version(DEFAULT_VERSION_NUM);
        bleKeyboard.begin();
    }

    bool isConnected() {
        return bleKeyboard.isConnected();
    }

    // Not safe to call from two tasks at once or from an interrupt.
    // MacroEngine holds its lock around every call below.
    void pressKey(uint16_t key) {
        if (!bleKeyboard.isConnected()) return;
        bleKeyboard.press((uint8_t)key);
    }

    // Releases also run while disconnected. Nothing is sent then, but the key leaves the stored
    // report. Otherwise it would be pressed again by the first key after reconnecting.
    void releaseKey(uint16_t key) {
        bleKeyboard.release((uint8_t)key);
    }

    void moveMouse(int16_t x, int16_t y) {
        bleKeyboard.sendMouse(bleKeyboard.mouseButtons(), x, y, 0);
    }

    void scrollMouse(int8_t amount) {
        bleKeyboard.sendMouse(bleKeyboard.mouseButtons(), 0, 0, amount);
    }

    void setMouseButton(uint8_t button, bool isDown) {
        uint8_t now = bleKeyboard.mouseButtons();
        bleKeyboard.sendMouse(isDown ? (now | button) : (now & ~button), 0, 0, 0);
    }

    void releaseAll() {
        bool hadButtons = bleKeyboard.mouseButtons() != 0;
        bleKeyboard.releaseAll();
        if (hadButtons) bleKeyboard.sendMouse(0, 0, 0, 0);
        // Repeated in case a packet is lost on the air
        for (uint8_t i = 0; i < 2 && bleKeyboard.isConnected(); i++) {
            delay(6);
            bleKeyboard.releaseAll();
            if (hadButtons) bleKeyboard.sendMouse(0, 0, 0, 0);
        }
    }
};

extern BleHidController hidController;

#endif // BLE_HID_H
