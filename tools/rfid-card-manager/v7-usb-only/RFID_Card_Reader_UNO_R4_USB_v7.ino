/*
  Dallmayr RFID USB Reader v7.0
  Arduino UNO R4 WiFi + MFRC522
  USB ONLY - NO WIFI / NO NETWORK CODE

  BEHAVIOUR
  ---------
  1. Plug the UNO R4 into a Windows PC with USB.
  2. The UNO R4 opens:
       https://dallmayr-telemetry.onrender.com/rfid-scanner
  3. Scan an RFID card.
  4. The UNO R4 types one HID record followed by Enter:

       RFID,UID HEX,ID DEC,REVERSE DEC 10 DIGITS,CARD TYPE

  5. The hosted scanner page captures the record and adds it to the table.

  RC522 -> UNO R4
  ---------------
  D10 -> SDA / SS
  D11 -> MOSI
  D12 -> MISO
  D13 -> SCK
  D9  -> RST

  IMPORTANT:
  UNO R4 GPIO is 5 V logic and MFRC522 is a 3.3 V device.
  Use a proper 5 V <-> 3.3 V push-pull logic-level translator on SPI/control.
  Power the MFRC522 from 3.3 V, never 5 V.
*/

#include <SPI.h>
#include <MFRC522.h>
#include <Keyboard.h>

#define RFID_SS_PIN   10
#define RFID_RST_PIN   9

#define USE_RGB_LED 1

#if USE_RGB_LED
  #define LED_RED_PIN    3
  #define LED_GREEN_PIN  5
  #define LED_BLUE_PIN   6
#endif

MFRC522 rfid(RFID_SS_PIN, RFID_RST_PIN);

static const char FIRMWARE_VERSION[] = "7.0-UNO-R4-USB";
static const char SCANNER_URL[] =
  "https://dallmayr-telemetry.onrender.com/rfid-scanner";

static const unsigned long USB_ENUMERATION_DELAY_MS = 3000;
static const unsigned long SAME_CARD_DELAY_MS = 1400;

String previousUID;
unsigned long lastScanMs = 0;

#if USE_RGB_LED
void setLed(bool red, bool green, bool blue) {
  digitalWrite(LED_RED_PIN, red ? HIGH : LOW);
  digitalWrite(LED_GREEN_PIN, green ? HIGH : LOW);
  digitalWrite(LED_BLUE_PIN, blue ? HIGH : LOW);
}

void showStarting() { setLed(true,  true,  false); } // yellow
void showReady()    { setLed(false, false, true ); } // blue
void showSuccess()  { setLed(false, true,  false); } // green
void showError()    { setLed(true,  false, false); } // red
#else
void showStarting() {}
void showReady() {}
void showSuccess() {}
void showError() {}
#endif

String uidHex() {
  String value;
  value.reserve(3 * rfid.uid.size);

  for (byte i = 0; i < rfid.uid.size; i++) {
    if (rfid.uid.uidByte[i] < 0x10) value += '0';
    value += String(rfid.uid.uidByte[i], HEX);
    if (i + 1 < rfid.uid.size) value += ' ';
  }

  value.toUpperCase();
  return value;
}

uint32_t idDecimal() {
  uint32_t result = 0;
  uint32_t factor = 1;

  for (byte i = 0; i < rfid.uid.size; i++) {
    result += (uint32_t)rfid.uid.uidByte[i] * factor;
    factor *= 256UL;
  }

  return result;
}

uint32_t reverseDecimal() {
  uint32_t result = 0;

  for (byte i = 0; i < rfid.uid.size; i++) {
    result = (result << 8) | rfid.uid.uidByte[i];
  }

  return result;
}

void padded10(uint32_t value, char *buffer, size_t bufferSize) {
  snprintf(buffer, bufferSize, "%010lu", (unsigned long)value);
}

String safeField(String value) {
  value.replace(",", " ");
  value.replace("|", "/");
  value.replace("\r", " ");
  value.replace("\n", " ");
  value.replace("\\", "/");
  value.replace("\"", "'");
  return value;
}

void openScannerWebsite() {
  Keyboard.begin();
  delay(300);
  Keyboard.releaseAll();

  // Windows + R -> type the hosted scanner URL -> Enter.
  Keyboard.press(KEY_LEFT_GUI);
  Keyboard.press('r');
  delay(150);
  Keyboard.releaseAll();

  delay(350);
  Keyboard.print(SCANNER_URL);
  delay(150);
  Keyboard.write(KEY_RETURN);
  Keyboard.releaseAll();

  Serial.println("USB|OPENED_SCANNER_URL");
}

String makeScanLine(const String &uid,
                    uint32_t normalDec,
                    const char *reverseText,
                    const String &cardType) {
  String line;
  line.reserve(110);

  line += "RFID,";
  line += uid;
  line += ",";
  line += String((unsigned long)normalDec);
  line += ",";
  line += reverseText;
  line += ",";
  line += cardType;

  return line;
}

void sendCardToWebsite(MFRC522::PICC_Type type) {
  if (rfid.uid.size != 4) {
    Serial.print("CARD|UNSUPPORTED_UID_LENGTH|");
    Serial.println(rfid.uid.size);
    return;
  }

  const String uid = uidHex();
  const uint32_t normalDec = idDecimal();
  const uint32_t reverseDec = reverseDecimal();

  char reverseText[11];
  padded10(reverseDec, reverseText, sizeof(reverseText));

  const String cardType =
    safeField(String(rfid.PICC_GetTypeName(type)));

  const String line =
    makeScanLine(uid, normalDec, reverseText, cardType);

  Serial.print("CARD|READ|UID|");
  Serial.print(uid);
  Serial.print("|ID|");
  Serial.print((unsigned long)normalDec);
  Serial.print("|REVERSE|");
  Serial.println(reverseText);

  Keyboard.print(line);
  Keyboard.write(KEY_RETURN);
  Keyboard.releaseAll();

  Serial.print("USB|SENT|");
  Serial.println(line);
}

void setup() {
#if USE_RGB_LED
  pinMode(LED_RED_PIN, OUTPUT);
  pinMode(LED_GREEN_PIN, OUTPUT);
  pinMode(LED_BLUE_PIN, OUTPUT);
#endif

  showStarting();

  Serial.begin(115200);

  SPI.begin();
  rfid.PCD_Init();
  delay(120);

  const byte version =
    rfid.PCD_ReadRegister(MFRC522::VersionReg);

  Serial.println();
  Serial.print("FIRMWARE|");
  Serial.println(FIRMWARE_VERSION);

  Serial.print("RC522|VERSION|0x");
  if (version < 0x10) Serial.print('0');
  Serial.println(version, HEX);

  if (version == 0x00 || version == 0xFF) {
    Serial.println("ERROR|MFRC522_NOT_DETECTED");
    showError();

    while (true) {
      delay(1000);
    }
  }

  rfid.PCD_SetAntennaGain(rfid.RxGain_max);

  delay(USB_ENUMERATION_DELAY_MS);
  openScannerWebsite();

  showReady();
  Serial.println("STATUS|READY|USB_ONLY");
}

void loop() {
  if (!rfid.PICC_IsNewCardPresent()) {
    delay(3);
    return;
  }

  if (!rfid.PICC_ReadCardSerial()) {
    Serial.println("CARD|READ_SERIAL_FAILED");
    delay(3);
    return;
  }

  const String currentUID = uidHex();
  const unsigned long now = millis();

  if (currentUID == previousUID &&
      (now - lastScanMs) < SAME_CARD_DELAY_MS) {
    rfid.PICC_HaltA();
    rfid.PCD_StopCrypto1();
    return;
  }

  previousUID = currentUID;
  lastScanMs = now;

  const MFRC522::PICC_Type type =
    rfid.PICC_GetType(rfid.uid.sak);

  showSuccess();
  sendCardToWebsite(type);
  delay(180);
  showReady();

  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
}
