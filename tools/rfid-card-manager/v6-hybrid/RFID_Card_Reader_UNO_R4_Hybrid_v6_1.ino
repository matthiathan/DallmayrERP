/*
  Dallmayr RFID Hybrid Reader v6.1
  Arduino UNO R4 WiFi + MFRC522

  TRANSPORT PRIORITY
  ------------------
  1. Wi-Fi + HTTPS to the hosted Dallmayr RFID scanner.
  2. If Wi-Fi is unavailable or HTTPS upload fails, USB HID fallback.

  USB HID FORMAT
  --------------
  RFID,UID HEX,ID DEC,REVERSE DEC 10 DIGITS,CARD TYPE

  Commas are used instead of pipe characters because they are more reliable
  across Windows keyboard layouts.

  HOSTED SITE
  -----------
  https://dallmayr-telemetry.onrender.com/rfid-scanner
*/

#include <SPI.h>
#include <MFRC522.h>
#include <Keyboard.h>
#include <WiFiS3.h>
#include "arduino_secrets.h"

#define RFID_SS_PIN    10
#define RFID_RST_PIN    9

#define USE_RGB_LED 1
#if USE_RGB_LED
  #define LED_RED_PIN    3
  #define LED_GREEN_PIN  5
  #define LED_BLUE_PIN   6
#endif

MFRC522 rfid(RFID_SS_PIN, RFID_RST_PIN);

static const char FIRMWARE_VERSION[] = "6.1-UNO-R4-HYBRID";
static const char READER_ID[] = "RFID-UNO-R4-001";

static const char WEB_HOST[] = "dallmayr-telemetry.onrender.com";
static const char SCANNER_URL[] =
  "https://dallmayr-telemetry.onrender.com/rfid-scanner";
static const char SCAN_PATH[] = "/api/rfid/scan";

static const unsigned long USB_ENUMERATION_DELAY_MS = 3000;
static const unsigned long SAME_CARD_DELAY_MS = 1400;
static const unsigned long WIFI_RETRY_MS = 15000;
static const unsigned long HTTPS_TIMEOUT_MS = 15000;

String previousUID;
unsigned long lastScanMs = 0;
unsigned long lastWiFiAttemptMs = 0;
int previousWiFiStatus = -999;

#if USE_RGB_LED
void setLed(bool r, bool g, bool b) {
  digitalWrite(LED_RED_PIN,   r ? HIGH : LOW);
  digitalWrite(LED_GREEN_PIN, g ? HIGH : LOW);
  digitalWrite(LED_BLUE_PIN,  b ? HIGH : LOW);
}
void showStarting() { setLed(true,  true,  false); } // yellow
void showReady()    { setLed(false, false, true ); } // blue
void showSuccess()  { setLed(false, true,  false); } // green
void showError()    { setLed(true,  false, false); } // red
void showWiFiSend() { setLed(false, true,  true ); } // cyan
#else
void showStarting() {}
void showReady() {}
void showSuccess() {}
void showError() {}
void showWiFiSend() {}
#endif

bool wifiConfigured() {
  return strlen(SECRET_SSID) > 0 &&
         strcmp(SECRET_SSID, "YOUR_WIFI_NAME") != 0;
}

void reportWiFiStatus() {
  const int status = WiFi.status();
  if (status == previousWiFiStatus) return;

  previousWiFiStatus = status;
  Serial.print("WIFI|STATUS|");
  Serial.println(status);

  if (status == WL_CONNECTED) {
    Serial.print("WIFI|CONNECTED|IP|");
    Serial.println(WiFi.localIP());
  }
}

void startWiFi() {
  if (!wifiConfigured()) return;
  if (WiFi.status() == WL_CONNECTED) return;

  Serial.print("WIFI|CONNECTING|");
  Serial.println(SECRET_SSID);
  WiFi.begin(SECRET_SSID, SECRET_PASS);
  lastWiFiAttemptMs = millis();
}

void maintainWiFi() {
  if (!wifiConfigured()) return;

  reportWiFiStatus();
  if (WiFi.status() == WL_CONNECTED) return;

  const unsigned long now = millis();
  if (lastWiFiAttemptMs == 0 || now - lastWiFiAttemptMs >= WIFI_RETRY_MS) {
    startWiFi();
  }
}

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

void openScannerWebsiteOverUsb() {
  Keyboard.begin();
  delay(300);
  Keyboard.releaseAll();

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

String makeHidLine(const String &uid,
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

void sendOverUsbHid(const String &line) {
  Keyboard.print(line);
  Keyboard.write(KEY_RETURN);
  Keyboard.releaseAll();

  Serial.print("TRANSPORT|USB_HID|OK|");
  Serial.println(line);
}

bool readHttpStatus(WiFiSSLClient &client, int &statusCode) {
  const unsigned long started = millis();
  String statusLine;

  while (millis() - started < HTTPS_TIMEOUT_MS) {
    while (client.available()) {
      const char c = (char)client.read();

      if (c == '\r') continue;
      if (c == '\n') {
        if (statusLine.startsWith("HTTP/")) {
          const int firstSpace = statusLine.indexOf(' ');
          if (firstSpace >= 0) {
            statusCode = statusLine.substring(firstSpace + 1).toInt();
            return statusCode >= 200 && statusCode < 300;
          }
        }
        return false;
      }

      if (statusLine.length() < 120) statusLine += c;
    }

    if (!client.connected()) break;
    delay(5);
  }

  return false;
}

bool sendOverWiFi(const String &uid,
                  uint32_t normalDec,
                  const char *reverseText,
                  const String &cardType) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("TRANSPORT|WIFI|SKIPPED|NOT_CONNECTED");
    return false;
  }

  WiFiSSLClient client;
  client.setTimeout(HTTPS_TIMEOUT_MS);

  Serial.println("TRANSPORT|WIFI|CONNECTING_TO_SERVER");

  if (!client.connect(WEB_HOST, 443)) {
    Serial.println("TRANSPORT|WIFI|CONNECT_FAILED");
    client.stop();
    return false;
  }

  String body;
  body.reserve(280);
  body += "{\"readerId\":\"";
  body += READER_ID;
  body += "\",\"uid\":\"";
  body += uid;
  body += "\",\"idDec\":\"";
  body += String((unsigned long)normalDec);
  body += "\",\"reverseDec\":\"";
  body += reverseText;
  body += "\",\"cardType\":\"";
  body += cardType;
  body += "\",\"firmware\":\"";
  body += FIRMWARE_VERSION;
  body += "\"}";

  client.print("POST ");
  client.print(SCAN_PATH);
  client.println(" HTTP/1.1");
  client.print("Host: ");
  client.println(WEB_HOST);
  client.println("User-Agent: Dallmayr-RFID-UNO-R4/6.1");
  client.println("Content-Type: application/json");
  client.print("x-rfid-key: ");
  client.println(SECRET_RFID_KEY);
  client.print("Content-Length: ");
  client.println(body.length());
  client.println("Connection: close");
  client.println();
  client.print(body);

  int statusCode = 0;
  const bool ok = readHttpStatus(client, statusCode);
  client.stop();

  Serial.print("TRANSPORT|WIFI|HTTP|");
  Serial.println(statusCode);

  return ok;
}

void processCard(MFRC522::PICC_Type type) {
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

  const String cardType = safeField(String(rfid.PICC_GetTypeName(type)));
  const String hidLine = makeHidLine(uid, normalDec, reverseText, cardType);

  Serial.print("CARD|READ|UID|");
  Serial.print(uid);
  Serial.print("|ID|");
  Serial.print((unsigned long)normalDec);
  Serial.print("|REVERSE|");
  Serial.println(reverseText);

  bool deliveredByWiFi = false;

  if (WiFi.status() == WL_CONNECTED) {
    showWiFiSend();
    deliveredByWiFi = sendOverWiFi(uid, normalDec, reverseText, cardType);
  }

  if (deliveredByWiFi) {
    Serial.println("SCAN|DELIVERED|WIFI");
  } else {
    sendOverUsbHid(hidLine);
    Serial.println("SCAN|DELIVERED|USB_FALLBACK");
  }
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

  const byte version = rfid.PCD_ReadRegister(MFRC522::VersionReg);

  Serial.println();
  Serial.print("FIRMWARE|");
  Serial.println(FIRMWARE_VERSION);
  Serial.print("RC522|VERSION|0x");
  if (version < 0x10) Serial.print('0');
  Serial.println(version, HEX);

  if (version == 0x00 || version == 0xFF) {
    Serial.println("ERROR|MFRC522_NOT_DETECTED");
    showError();
    while (true) delay(1000);
  }

  rfid.PCD_SetAntennaGain(rfid.RxGain_max);

  delay(USB_ENUMERATION_DELAY_MS);
  openScannerWebsiteOverUsb();

  if (wifiConfigured()) {
    startWiFi();
  } else {
    Serial.println("WIFI|NOT_CONFIGURED|EDIT_ARDUINO_SECRETS_H");
    Serial.println("WIFI|USB_FALLBACK_AVAILABLE");
  }

  showReady();
  Serial.println("STATUS|READY");
}

void loop() {
  maintainWiFi();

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

  const MFRC522::PICC_Type type = rfid.PICC_GetType(rfid.uid.sak);

  showSuccess();
  processCard(type);
  delay(180);
  showReady();

  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
}
