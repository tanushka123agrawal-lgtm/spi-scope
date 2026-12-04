/*
 SPI Scope passive probe for Arduino Uno R3 / classic Nano (ATmega328P).
 D8=CS, D9=SCK, D10=MOSI, D11=MISO, GND=common ground.
 Capture pins are inputs without pullups; this sketch never drives the bus.
 For a low-speed demonstration, start at 100 Hz SCK or less. This is not a
 MHz-class logic analyzer. Use only compatible logic levels and a common GND.
*/
#include <Arduino.h>
#include <avr/interrupt.h>
#include <util/atomic.h>
#if !defined(__AVR_ATmega328P__)
#error "Select an ATmega328P Arduino Uno R3 or classic Nano."
#endif

struct Sample { uint32_t us; uint8_t levels; };
constexpr uint8_t MASK = 0x0F;
constexpr uint8_t QUEUE_MASK = 127;
volatile Sample queue[128];
volatile uint8_t head = 0, tail = 0, lastLevels = 0;
volatile uint16_t dropped = 0;

ISR(PCINT0_vect) {
  const uint8_t levels = PINB & MASK;
  if (levels == lastLevels) return;
  lastLevels = levels;
  const uint8_t next = (head + 1) & QUEUE_MASK;
  if (next == tail || dropped) {
    if (dropped != UINT16_MAX) ++dropped;
    return;
  }
  queue[head].us = micros();
  queue[head].levels = levels;
  head = next;
}

void emitSample(const Sample &s) {
  Serial.print(s.us);
  for (uint8_t bit = 0; bit < 4; ++bit) {
    Serial.write(',');
    Serial.write((s.levels & (1 << bit)) ? '1' : '0');
  }
  Serial.write('\n');
}

void setup() {
  for (uint8_t p = 8; p <= 11; ++p) pinMode(p, INPUT);
  Serial.begin(115200);
  Serial.println(F("!spi-scope,1"));
  Sample initial;
  ATOMIC_BLOCK(ATOMIC_RESTORESTATE) {
    PCMSK0 = MASK;
    PCIFR = _BV(PCIF0);
    initial.us = micros();
    initial.levels = lastLevels = PINB & MASK;
    PCICR |= _BV(PCIE0);
  }
  emitSample(initial);
}

void loop() {
  Sample s;
  bool have = false;
  uint32_t loss = 0;
  ATOMIC_BLOCK(ATOMIC_RESTORESTATE) {
    if (dropped) {
      loss = uint32_t(dropped) + ((head - tail) & QUEUE_MASK);
      dropped = 0;
      tail = head;
      s.us = micros();
      s.levels = lastLevels = PINB & MASK;
      have = true;
    } else if (tail != head) {
      s.us = queue[tail].us;
      s.levels = queue[tail].levels;
      tail = (tail + 1) & QUEUE_MASK;
      have = true;
    }
  }
  if (loss) {
    Serial.print(F("!gap,"));
    Serial.println(loss);
  }
  if (have) emitSample(s);
}
