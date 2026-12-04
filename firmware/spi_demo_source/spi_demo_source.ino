/* Optional second Arduino: standalone, synthetic SPI-like source, mode 0.
   Disconnect any other bus drivers. D8=CS, D9=SCK, D10=MOSI, D11=MISO.
   Both data lines are intentionally driven by this one board for the demo. */
#include <Arduino.h>
constexpr uint8_t CS=8, SCK=9, MOSI=10, MISO=11;
void frame(const uint8_t *tx, const uint8_t *rx, uint8_t count) {
  digitalWrite(CS, LOW);
  delay(5);
  for(uint8_t i=0;i<count;++i) {
    const uint8_t bit=7-(i%8);
    digitalWrite(MOSI,(tx[i/8]>>bit)&1);
    digitalWrite(MISO,(rx[i/8]>>bit)&1);
    delay(5);
    digitalWrite(SCK,HIGH);
    delay(5);
    digitalWrite(SCK,LOW);
  }
  delay(5);
  digitalWrite(CS,HIGH);
}
void setup() {
  digitalWrite(CS,HIGH);pinMode(CS,OUTPUT);
  pinMode(SCK,OUTPUT);pinMode(MOSI,OUTPUT);pinMode(MISO,OUTPUT);
}
void loop() {
  const uint8_t tx[]={0xA5,0x3C}, rx[]={0x5A,0xC3};
  frame(tx,rx,16);
  delay(600);
  frame(tx,rx,11);
  delay(1000);
}
