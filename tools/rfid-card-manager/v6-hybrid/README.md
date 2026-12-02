# RFID UNO R4 Hybrid v6

Target: Arduino UNO R4 WiFi + MFRC522.

Live scanner:
https://dallmayr-telemetry.onrender.com/rfid-scanner

- Wi-Fi connected: scans are uploaded by HTTPS to the live website.
- Wi-Fi unavailable/upload fails: the same scan falls back to USB HID.
- USB connection still opens the scanner page automatically on Windows.
- Reverse DEC remains exactly 10 digits.

Keep `arduino_secrets.h` beside the .ino file. The public repository contains
only a template; never commit the live device upload key or Wi-Fi password.
