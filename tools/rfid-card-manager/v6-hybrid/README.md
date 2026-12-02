# RFID UNO R4 Hybrid v6.1

Target: Arduino UNO R4 WiFi + MFRC522.

Live scanner:
https://dallmayr-telemetry.onrender.com/rfid-scanner

## Transport behavior

- Wi-Fi connected: scans are uploaded by HTTPS to the live website.
- Wi-Fi unavailable or HTTPS upload fails: the same scan falls back to USB HID.
- USB connection still opens the scanner page automatically on Windows.
- Reverse DEC remains exactly 10 digits.
- USB HID v6.1 uses a comma-separated record instead of pipe characters for better Windows keyboard-layout compatibility.
- The website accepts the new comma format, the older pipe format, and a plain Reverse DEC line.
- The browser suppresses a duplicate when the same scan arrives through two transports within a short interval.

## Required Wi-Fi setup

Keep `arduino_secrets.h` beside the .ino file.

Set:

```cpp
#define SECRET_SSID "YOUR_WIFI_NAME"
#define SECRET_PASS "YOUR_WIFI_PASSWORD"
```

If those values are left unchanged, the firmware deliberately runs in USB-only mode and Serial Monitor prints:

```text
WIFI|NOT_CONFIGURED|EDIT_ARDUINO_SECRETS_H
```

The public repository contains only a secrets template. Never commit the live Wi-Fi password or RFID device upload key.

## Useful Serial Monitor diagnostics

At 115200 baud:

```text
CARD|READ|...
TRANSPORT|WIFI|HTTP|201
SCAN|DELIVERED|WIFI
```

or, when falling back to USB:

```text
TRANSPORT|USB_HID|OK|...
SCAN|DELIVERED|USB_FALLBACK
```
