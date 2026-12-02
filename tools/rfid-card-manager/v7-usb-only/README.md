# RFID UNO R4 USB-only v7

Target:
- Arduino UNO R4 WiFi
- MFRC522 / RC522
- USB cable to Windows PC

Scanner:
https://dallmayr-telemetry.onrender.com/rfid-scanner

This version contains no Wi-Fi or remote upload code.

## Operation

1. Plug the UNO R4 into the Windows PC.
2. The firmware opens the hosted scanner page using USB HID.
3. Scan a card.
4. The firmware types:
   RFID,UID HEX,ID DEC,REVERSE DEC 10 DIGITS,CARD TYPE
5. The page stores the scan locally and can export CSV for Excel.

## Serial diagnostics

115200 baud.

Expected startup:
FIRMWARE|7.0-UNO-R4-USB
RC522|VERSION|0x..
USB|OPENED_SCANNER_URL
STATUS|READY|USB_ONLY

Expected scan:
CARD|READ|UID|...
USB|SENT|RFID,...

## Upload recovery

If Arduino IDE cannot upload because the HID sketch owns the USB interface:
1. Close Serial Monitor.
2. Double-press RESET quickly.
3. Wait for the bootloader LED pulse.
4. Re-select the new UNO R4 COM port.
5. Upload again.
