/*
 GREEN AGRO - ESP32 / Arduino IDE
 Firebase Realtime Database REST protocol

 PINOS ASSUMIDOS:
   DHT11 DATA      GPIO4
   Water Sensor AO GPIO35 (ESP32 classico)
   Relé IN         GPIO33

 PROTOCOLO FIREBASE:
   Dashboard escreve: /comandos/motor.json
   Exemplo: {"id":"cmd-0001","acao":"auto"}
   acao: auto | manual | on | off | desbloquear

   ESP32 escreve:
     /estado.json       estado confirmado e alertas
     /telemetria.json   leituras e valores RAW
     /logs/<id>.json    eventos

 NOTAS:
 - Wi-Fi, Firebase URL e eventual token devem ser configurados abaixo.
 - Assumido relé ACTIVE HIGH; confirmar no módulo real.
 - GPIO35 é aplicável ao ESP32 clássico, não a todas as variantes.
 - RAW 1000/1400 e temporizações são provisórios; calibrar antes de uso real.
 - Sensor analógico não consegue diagnosticar sozinho cabo/sensor desligado.
 - setInsecure() é apenas para protótipo: não usar assim em produção.
 - O HTTP REST é síncrono e pode atrasar o loop se a rede falhar. Para sistema
   crítico, usar comunicação não bloqueante e protecções eléctricas independentes.
*/

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <Preferences.h>
#include <time.h>

// -------------------- CONFIGURAÇÃO --------------------
const char* WIFI_SSID = "Home-Nation";
const char* WIFI_PASSWORD = "ovvx2646Ds.c";
const char* FIREBASE_HOST = "https://terraflow-iot-default-rtdb.firebaseio.com";
const char* FIREBASE_AUTH = "";  // Token, se as regras Firebase exigirem.

constexpr uint8_t DHT_PIN = 4;
constexpr uint8_t WATER_PIN = 35;
constexpr uint8_t RELAY_PIN = 33;
#define DHT_TYPE DHT11

// Confirmar a polaridade do relé. ACTIVE HIGH assumido:
constexpr uint8_t RELAY_ON_LEVEL = HIGH;
constexpr uint8_t RELAY_OFF_LEVEL = LOW;

// Calibração provisória do Water Sensor:
constexpr int RAW_DRY = 1000;
constexpr int RAW_WET = 1400;
constexpr uint8_t CONFIRM_SAMPLES = 3;

// Temporizações provisórias:
constexpr uint32_t SENSOR_INTERVAL_MS = 1000;
constexpr uint32_t DHT_INTERVAL_MS = 2500;
constexpr uint32_t COMMAND_INTERVAL_MS = 3000;
constexpr uint32_t TELEMETRY_INTERVAL_MS = 10000;
constexpr uint32_t STATE_INTERVAL_MS = 5000;
constexpr uint32_t WIFI_RETRY_MS = 10000;
constexpr uint32_t HTTP_TIMEOUT_MS = 1800;
constexpr uint32_t MIN_AUTO_RUN_MS = 10000;
constexpr uint32_t MAX_PUMP_ON_MS = 120000;
constexpr uint32_t MAX_AUTO_WITHOUT_WET_MS = 120000;

DHT dht(DHT_PIN, DHT_TYPE);
Preferences prefs;
WiFiClientSecure tls;

enum Mode { MANUAL_MODE,
            AUTO_MODE };
enum Soil { SOIL_UNKNOWN,
            SOIL_DRY,
            SOIL_WET,
            SOIL_BETWEEN };

Mode mode = MANUAL_MODE;
Soil soil = SOIL_UNKNOWN;

bool pumpOn = false;
bool locked = false;
bool adcValid = false;
bool tempValid = false;
bool airHumidityValid = false;

int waterRaw = 0;
float airTemp = NAN;
float airHumidity = NAN;

uint8_t dryCount = 0;
uint8_t wetCount = 0;

uint32_t pumpStartedAt = 0;
uint32_t autoStartedAt = 0;
uint32_t lastSensorAt = 0;
uint32_t lastDhtAt = 0;
uint32_t lastCommandAt = 0;
uint32_t lastTelemetryAt = 0;
uint32_t lastStateAt = 0;
uint32_t lastWifiAt = 0;

String lastCommandId;
String alertText;
String commandResult = "A aguardar comandos";

const char* modeText() {
  return mode == AUTO_MODE ? "automatico" : "manual";
}
const char* soilText() {
  if (soil == SOIL_DRY) return "seco";
  if (soil == SOIL_WET) return "humido";
  if (soil == SOIL_BETWEEN) return "zona_histerese";
  return "desconhecido";
}

String makeUrl(const String& path) {
  String u = String(FIREBASE_HOST) + path;
  if (strlen(FIREBASE_AUTH) > 0) {
    u += (u.indexOf('?') >= 0) ? "&auth=" : "?auth=";
    u += FIREBASE_AUTH;
  }
  return u;
}

bool firebase(const char* method, const String& path,
              const String& payload, String* answer = nullptr) {
  if (WiFi.status() != WL_CONNECTED) return false;

  HTTPClient http;
  http.setTimeout(HTTP_TIMEOUT_MS);
  tls.setInsecure();  // Apenas protótipo; instalar CA certificate em produção.

  if (!http.begin(tls, makeUrl(path))) return false;
  http.addHeader("Content-Type", "application/json");

  int status = -1;
  if (!strcmp(method, "GET")) status = http.GET();
  else if (!strcmp(method, "PUT")) status = http.PUT(payload);
  else if (!strcmp(method, "PATCH")) status = http.sendRequest("PATCH", payload);
  else if (!strcmp(method, "DELETE")) status = http.sendRequest("DELETE");

  if (answer && status > 0) *answer = http.getString();
  bool ok = status >= 200 && status < 300;
  http.end();
  return ok;
}

uint32_t unixTime() {
  time_t t = time(nullptr);
  return t > 1700000000 ? (uint32_t)t : 0;
}

void addTimestamp(JsonDocument& doc) {
  uint32_t t = unixTime();
  if (t) doc["timestamp"] = t;
}

void logEvent(const String& type, const String& message) {
  StaticJsonDocument<384> d;
  d["tipo"] = type;
  d["mensagem"] = message;
  d["modo"] = modeText();
  d["bombaLigada"] = pumpOn;
  d["soloRaw"] = waterRaw;
  d["uptimeMs"] = millis();
  addTimestamp(d);
  String body;
  serializeJson(d, body);
  firebase("PUT", "/logs/" + String(millis()) + ".json", body);
}

void relayWrite(bool on) {
  digitalWrite(RELAY_PIN, on ? RELAY_ON_LEVEL : RELAY_OFF_LEVEL);
  pumpOn = on;
}

void saveLock() {
  prefs.putBool("locked", locked);
  prefs.putString("alert", alertText);
}

void stopPump(const String& reason) {
  if (pumpOn) {
    relayWrite(false);
    Serial.println("BOMBA OFF: " + reason);
    logEvent("bomba_desligada", reason);
  }
  pumpStartedAt = 0;
}

void safetyLock(const String& reason) {
  stopPump("Bloqueio de segurança: " + reason);
  locked = true;
  alertText = reason;
  mode = MANUAL_MODE;
  saveLock();
  Serial.println("BLOQUEIO: " + reason);
  logEvent("bloqueio_seguranca", reason);
}

void clearLock() {
  locked = false;
  alertText = "";
  saveLock();
  logEvent("bloqueio_removido", "Desbloqueio autorizado pelo utilizador.");
}

void pumpStart(const String& reason) {
  if (locked || pumpOn) return;
  relayWrite(true);
  pumpStartedAt = millis();
  Serial.println("BOMBA ON: " + reason);
  logEvent("bomba_ligada", reason);
}

void goManual() {
  stopPump("Mudança para modo MANUAL.");
  mode = MANUAL_MODE;
  dryCount = wetCount = 0;
  commandResult = "Modo MANUAL confirmado pelo ESP32";
}

void goAuto() {
  stopPump("Entrada em modo AUTOMÁTICO.");
  if (locked) {
    mode = MANUAL_MODE;
    commandResult = "AUTO recusado: bloqueio de segurança activo";
    return;
  }
  mode = AUTO_MODE;
  dryCount = wetCount = 0;
  autoStartedAt = 0;
  commandResult = "Modo AUTOMÁTICO confirmado pelo ESP32";
}

int readWaterMedian() {
  const uint8_t N = 7;
  int a[N];
  for (uint8_t i = 0; i < N; i++) {
    a[i] = analogRead(WATER_PIN);
    delay(8);
  }
  for (uint8_t i = 0; i < N - 1; i++) {
    for (uint8_t j = i + 1; j < N; j++) {
      if (a[j] < a[i]) {
        int x = a[i];
        a[i] = a[j];
        a[j] = x;
      }
    }
  }
  return a[N / 2];
}

void readWater() {
  waterRaw = readWaterMedian();
  adcValid = waterRaw >= 0 && waterRaw <= 4095;

  if (waterRaw <= RAW_DRY) {
    if (dryCount < 255) dryCount++;
    wetCount = 0;
    if (dryCount >= CONFIRM_SAMPLES) soil = SOIL_DRY;
    else if (soil == SOIL_UNKNOWN) soil = SOIL_BETWEEN;
  } else if (waterRaw >= RAW_WET) {
    if (wetCount < 255) wetCount++;
    dryCount = 0;
    if (wetCount >= CONFIRM_SAMPLES) soil = SOIL_WET;
    else if (soil == SOIL_UNKNOWN) soil = SOIL_BETWEEN;
  } else {
    dryCount = wetCount = 0;
    if (soil == SOIL_UNKNOWN) soil = SOIL_BETWEEN;
    // Mantém a última condição confirmada na zona de histerese.
  }

  Serial.printf("RAW=%d | solo=%s\n", waterRaw, soilText());
}

void readDht() {
  if (millis() - lastDhtAt < DHT_INTERVAL_MS) return;
  lastDhtAt = millis();
  float h = dht.readHumidity();
  float t = dht.readTemperature();
  airHumidityValid = !isnan(h);
  tempValid = !isnan(t);
  if (airHumidityValid) airHumidity = h;
  if (tempValid) airTemp = t;
}

void controlAuto() {
  if (mode != AUTO_MODE || locked) return;
  if (!adcValid) {
    safetyLock("Leitura ADC inválida. Verifique o sensor e as ligações.");
    return;
  }

  if (!pumpOn) {
    if (soil == SOIL_WET) {
      autoStartedAt = 0;
      return;
    }
    if (soil == SOIL_DRY && dryCount >= CONFIRM_SAMPLES) {
      pumpStart("Solo seco confirmado.");
      autoStartedAt = millis();
    }
    return;
  }

  if (soil == SOIL_WET && millis() - pumpStartedAt >= MIN_AUTO_RUN_MS) {
    stopPump("Humidade suficiente confirmada.");
    autoStartedAt = 0;
    return;
  }

  if (autoStartedAt && millis() - autoStartedAt >= MAX_AUTO_WITHOUT_WET_MS) {
    safetyLock("Não foi detectado aumento suficiente de humidade durante a irrigação. Verifique a reserva de água, tubagem, bomba e sensor.");
  }
}

void enforcePumpLimit() {
  if (pumpOn && millis() - pumpStartedAt >= MAX_PUMP_ON_MS) {
    safetyLock("Tempo máximo de funcionamento da bomba excedido.");
  }
}

void publishState(bool force = false) {
  if (!force && millis() - lastStateAt < STATE_INTERVAL_MS) return;
  lastStateAt = millis();

  StaticJsonDocument<640> d;
  d["deviceId"] = "GREEN_AGRO_ESP32";
  d["modo"] = modeText();
  d["bombaLigada"] = pumpOn;
  d["estadoBomba"] = pumpOn ? "ligada" : "desligada";
  d["soloRaw"] = waterRaw;
  d["soloCondicao"] = soilText();
  d["leituraAdcValida"] = adcValid;
  d["bloqueioSeguranca"] = locked;
  d["alerta"] = alertText;
  d["ultimoComandoId"] = lastCommandId;
  d["ultimoResultadoComando"] = commandResult;
  d["wifiLigado"] = WiFi.status() == WL_CONNECTED;
  d["rssi"] = WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0;
  d["uptimeMs"] = millis();
  addTimestamp(d);

  String body;
  serializeJson(d, body);
  firebase("PUT", "/estado.json", body);
}

void publishTelemetry(bool force = false) {
  if (!force && millis() - lastTelemetryAt < TELEMETRY_INTERVAL_MS) return;
  lastTelemetryAt = millis();

  StaticJsonDocument<384> d;
  d["soloRaw"] = waterRaw;
  d["soloCondicao"] = soilText();
  d["leituraAdcValida"] = adcValid;
  if (tempValid) d["temperatura"] = airTemp;
  else d["temperatura"] = nullptr;
  if (airHumidityValid) d["humidadeAr"] = airHumidity;
  else d["humidadeAr"] = nullptr;
  d["bombaLigada"] = pumpOn;
  d["modo"] = modeText();
  d["uptimeMs"] = millis();
  addTimestamp(d);

  String body;
  serializeJson(d, body);
  firebase("PUT", "/telemetria.json", body);
}

void handleCommand(const String& json) {
  StaticJsonDocument<384> d;
  if (deserializeJson(d, json)) {
    commandResult = "JSON de comando inválido";
    return;
  }

  String id = d["id"] | "";
  String action = d["acao"] | "";
  if (!id.length() || !action.length()) return;

  if (id == lastCommandId) {
    commandResult = "Comando já processado pelo ESP32";
    publishState(true);
    firebase("DELETE", "/comandos/motor.json", "");
    return;
  }

  if (action == "auto") {
    goAuto();
  } else if (action == "manual") {
    goManual();
  } else if (action == "on") {
    if (locked) commandResult = "LIGAR recusado: bloqueio de segurança activo";
    else {
      mode = MANUAL_MODE;
      pumpStart("Comando manual do dashboard.");
      commandResult = "Comando LIGAR processado";
    }
  } else if (action == "off") {
    mode = MANUAL_MODE;
    stopPump("Comando DESLIGAR recebido do dashboard.");
    commandResult = "Comando DESLIGAR processado";
  } else if (action == "desbloquear") {
    clearLock();
    mode = MANUAL_MODE;
    commandResult = "Desbloqueado; permanece em MANUAL";
  } else {
    commandResult = "Acção desconhecida: " + action;
  }

  lastCommandId = id;
  prefs.putString("lastcmd", id);
  publishState(true);
  firebase("DELETE", "/comandos/motor.json", "");
}

void pollCommand() {
  if (millis() - lastCommandAt < COMMAND_INTERVAL_MS) return;
  lastCommandAt = millis();

  String response;
  if (!firebase("GET", "/comandos/motor.json", "", &response)) return;
  response.trim();
  if (response.length() && response != "null") handleCommand(response);
}

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  if (millis() - lastWifiAt < WIFI_RETRY_MS) return;
  lastWifiAt = millis();
  Serial.println("A ligar ao Wi-Fi...");
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void setup() {
  Serial.begin(115200);
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, RELAY_OFF_LEVEL);  // Estado seguro no arranque.
  pinMode(WATER_PIN, INPUT);
  analogReadResolution(12);
  analogSetPinAttenuation(WATER_PIN, ADC_11db);

  dht.begin();
  prefs.begin("greenagro", false);
  lastCommandId = prefs.getString("lastcmd", "");
  locked = prefs.getBool("locked", false);
  alertText = prefs.getString("alert", "");

  mode = MANUAL_MODE;  // Arranque sempre em MANUAL.
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  lastWifiAt = millis();

  configTime(2 * 3600, 0, "pool.ntp.org", "time.google.com");

  Serial.println("\nGREEN AGRO - ESP32 iniciado");
  Serial.println("Modo inicial: MANUAL | Bomba: DESLIGADA");
  readWater();
  readDht();
}

void loop() {
  uint32_t now = millis();
  connectWifi();

  if (now - lastSensorAt >= SENSOR_INTERVAL_MS) {
    lastSensorAt = now;
    readWater();
  }
  readDht();

  // Primeiro a segurança e a decisão local; depois as comunicações cloud.
  enforcePumpLimit();
  controlAuto();

  if (WiFi.status() == WL_CONNECTED) {
    pollCommand();
    publishTelemetry();
    publishState();
  }
  delay(5);
}
