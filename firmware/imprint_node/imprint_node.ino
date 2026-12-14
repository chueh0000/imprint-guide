#include <Arduino.h>
#include <Wire.h>

// --- Pin Definitions (避開 Strapping: GPIO 2, 8, 9) ---
constexpr uint8_t DOUT_PINS[3] = {0, 1, 3};
constexpr uint8_t SCK_PINS[3]  = {10, 6, 7};
constexpr uint8_t I2C_SDA      = 4;
constexpr uint8_t I2C_SCL      = 5;
constexpr uint8_t MPU_ADDR     = 0x68;

// Calibration state (Step 06 實測後填入各通道 scale_i)
long  hxOffset[3] = {0, 0, 0};
float hxScale[3]  = {1.0f, 1.0f, 1.0f}; // 1.0f = 先輸出扣零後原始 counts
float latestF[3]  = {0.0f, 0.0f, 0.0f};
long  rawLast[3]  = {0, 0, 0};

int32_t imuBias[6] = {0, 0, 0, 0, 0, 0}; // ax, ay, az(扣 1g), gx, gy, gz

// 讀取單片 HX711 (24-bit signed, Gain 128 = 25 pulses)
long readHX711Raw(uint8_t ch) {
  const uint8_t dout = DOUT_PINS[ch];
  const uint8_t sck  = SCK_PINS[ch];
  uint32_t value = 0;

  for (uint8_t i = 0; i < 24; ++i) {
    noInterrupts(); // 確保 SCK HIGH 絕不超過 60 us 休眠門檻
    digitalWrite(sck, HIGH);
    delayMicroseconds(1);
    value = (value << 1) | (digitalRead(dout) & 0x1);
    digitalWrite(sck, LOW);
    interrupts();
    delayMicroseconds(1);
  }
  // 第 25 個脈波設定下次轉換為 Channel A, Gain 128
  noInterrupts();
  digitalWrite(sck, HIGH);
  delayMicroseconds(1);
  digitalWrite(sck, LOW);
  interrupts();

  if (value & 0x800000UL) value |= 0xFF000000UL; // 24-bit 二補數符號擴展
  return static_cast<long>(value);
}

int16_t readInt16BE() {
  const uint8_t hi = static_cast<uint8_t>(Wire.read());
  const uint8_t lo = static_cast<uint8_t>(Wire.read());
  return static_cast<int16_t>((static_cast<uint16_t>(hi) << 8) | lo);
}

bool initMPU6050() {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x6B); // PWR_MGMT_1
  Wire.write(0x00); // 解除休眠
  if (Wire.endTransmission() != 0) return false;

  // 設定加速度計 ±4g (0x08 -> 8192 LSB/g)、陀螺儀 ±500 dps (0x08)
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x1C);
  Wire.write(0x08);
  Wire.endTransmission();

  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x1B);
  Wire.write(0x08);
  return (Wire.endTransmission() == 0);
}

bool readMPU6050(int16_t out[6]) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B); // ACCEL_XOUT_H
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(MPU_ADDR, static_cast<uint8_t>(14)) != 14) return false;

  out[0] = readInt16BE(); // ax
  out[1] = readInt16BE(); // ay
  out[2] = readInt16BE(); // az
  (void)readInt16BE();    // skip temp
  out[3] = readInt16BE(); // gx
  out[4] = readInt16BE(); // gy
  out[5] = readInt16BE(); // gz
  return true;
}

void tareLoadCells() {
  for (uint8_t c = 0; c < 3; ++c) hxOffset[c] = rawLast[c];
}

void zeroIMU() {
  int64_t sum[6] = {0};
  int valid = 0;
  for (int i = 0; i < 50; ++i) {
    int16_t s[6];
    if (readMPU6050(s)) {
      for (int k = 0; k < 6; ++k) sum[k] += s[k];
      ++valid;
    }
    delay(5);
  }
  if (valid > 0) {
    for (int k = 0; k < 6; ++k) imuBias[k] = sum[k] / valid;
    imuBias[2] -= 8192; // ±4g 模式下靜止水平朝上 az 應保留 +1g (8192 LSB)
  }
}

void setup() {
  Serial.begin(115200);
  for (uint8_t c = 0; c < 3; ++c) {
    pinMode(DOUT_PINS[c], INPUT);
    pinMode(SCK_PINS[c], OUTPUT);
    digitalWrite(SCK_PINS[c], LOW);
  }
  Wire.begin(I2C_SDA, I2C_SCL);
  Wire.setClock(400000);
  Wire.setTimeOut(20); // 防止印章線材瞬斷卡死主迴圈
  initMPU6050();
}

void loop() {
  // 1. 處理下行單字元指令 ('T' = Tare, 'Z' = IMU Zero)
  while (Serial.available() > 0) {
    const char cmd = Serial.read();
    if (cmd == 'T' || cmd == 't') tareLoadCells();
    if (cmd == 'Z' || cmd == 'z') zeroIMU();
  }

  // 2. 非阻塞檢查三路 HX711：哪一路 DOUT 變 LOW 就立刻讀取並更新快取
  bool anyHXUpdated = false;
  for (uint8_t c = 0; c < 3; ++c) {
    if (digitalRead(DOUT_PINS[c]) == LOW) {
      rawLast[c] = readHX711Raw(c);
      latestF[c] = (rawLast[c] - hxOffset[c]) / hxScale[c];
      anyHXUpdated = true;
    }
  }

  // 3. 以固定節拍（Phase 1: 20 ms / 50 Hz 封包，Phase 2 可調至 12 ms / 83 Hz）輸出最新快照
  static uint32_t lastTxMs = 0;
  const uint32_t now = millis();
  if (now - lastTxMs >= 20 || anyHXUpdated) {
    if (now - lastTxMs < 10) return; // 節流避免塞滿緩衝區
    lastTxMs = now;

    int16_t imu[6] = {0};
    if (!readMPU6050(imu)) {
      initMPU6050(); // I2C 斷線自動重連，不中斷荷重元串流
    }

    Serial.printf("%lu,%.2f,%.2f,%.2f,%ld,%ld,%ld,%ld,%ld,%ld\n",
      static_cast<unsigned long>(now),
      latestF[0], latestF[1], latestF[2],
      static_cast<long>(imu[0] - imuBias[0]),
      static_cast<long>(imu[1] - imuBias[1]),
      static_cast<long>(imu[2] - imuBias[2]),
      static_cast<long>(imu[3] - imuBias[3]),
      static_cast<long>(imu[4] - imuBias[4]),
      static_cast<long>(imu[5] - imuBias[5]));
  }
}
