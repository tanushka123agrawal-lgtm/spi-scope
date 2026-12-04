# SPI Scope
## Intelligent Real-Time SPI Debugging and Traffic Analysis System

SPI Scope is a passive analyzer for one SPI chip-select line. It turns timestamped CS, SCK, MOSI and MISO states into 8-bit transactions, shows both directions in hex, and highlights patterns worth checking. All analysis runs in the browser. No account, cloud service, API key or internet connection is needed to run the dashboard.

## Start here (Windows, no hardware)

1. Extract the entire ZIP. Keep `index.html`, `engine.js` and `app.js` together.
2. Open `index.html` in a modern desktop browser, then click **Run demo**.
3. After a few seconds, click **Stop**. A normal frame shows MOSI `A5 3C` and MISO `5A C3`. The demo also includes an 11-bit frame and a simulated data transition on a sampling edge.
4. Click a frame number to inspect its waveform. Use **Flagged only** or search for a hex byte. **Export report CSV** downloads all retained decoded frames, regardless of the filters.

**Try a saved capture:** Set Mode 0, MSB first, Active low and **Min. pulse = 80 ns**. Click **Import CSV** and choose `samples/mode0-demo.csv`. Expect 4 frames: two clean frames (16 and 32 bits), an 11-bit frame and an 8-bit frame with a short pulse. The simulated nominal clock is 1 MHz. This does **not** mean the Arduino can capture SPI at 1 MHz.

## Live capture: Arduino Uno R3 / classic Nano (ATmega328P)

This is a **slow, educational input-only probe**, not a full-speed logic analyzer. Start with a known-clean bus at around **100 Hz or slower**. This is a suggested starting point, not a measured bandwidth guarantee. For normal kHz/MHz SPI traffic, use a suitably rated logic analyzer and convert its saved export to the CSV format below.

### Wiring

Use a **low-voltage bench circuit you own or are authorized to test**. Power the boards down before wiring. The table assumes compatible **5 V logic**. If the target is 3.3 V, 1.8 V, or otherwise different, use a voltage-compatible logic analyzer or appropriate level translation; do not assume compatibility. Do not connect either board’s power pin to the other board. Keep wires short.

| Existing SPI signal | Capture Uno pin | Direction at probe |
|---|---|---|
| CS / SS | D8 | Input |
| SCK / CLK | D9 | Input |
| MOSI / COPI | D10 | Input |
| MISO / CIPO | D11 | Input |
| GND | GND | Shared ground |

The probe uses the pin assignments above, **not** the Uno’s native SPI header. The capture sketch does not drive any bus signals or enable pull-ups. Connect only to a bus that already drives its signals; an undriven input can float.

### Upload and run

1. Open `firmware/spi_capture/spi_capture.ino` in Arduino IDE. Select **Arduino Uno** for an Uno R3 or the matching **Arduino Nano** ATmega328P board/processor for a classic Nano. Upload to the **capture** board.
2. Close Arduino Serial Monitor and anything else using the capture COM port.
3. Open the app in desktop **Chrome or Edge**. If **Connect Arduino** says Web Serial is unavailable when opened from disk, open Command Prompt in the extracted `SPI-Scope` folder and run `py -m http.server 8000 --bind 127.0.0.1` (Python 3 required), then open `http://localhost:8000`. The server is local; stop it with Ctrl+C. A managed browser can still block Web Serial.
4. Select the known bus mode, bit order and CS polarity. Leave **Min. pulse** at 0 initially. Click **Connect Arduino** and choose the capture COM port. If it stays at **WAITING**, press RESET on the capture board. Start the target transfer **after** the app shows **LIVE**. The USB serial link runs at 115200 baud.
5. For an isolated hardware demo, flash `firmware/spi_demo_source/spi_demo_source.ino` onto a **second** 5 V Uno. With both boards disconnected from power, wire D8-to-D8, D9-to-D9, D10-to-D10, D11-to-D11 and GND-to-GND. Do **not** connect the demo source to an existing bus: it drives both data lines. Select Mode 0, MSB first, Active low. Expect `A5 3C` / `5A C3`, followed by an 11-bit frame flagged **Incomplete byte**.

## Bring a capture from a faster logic analyzer

Export sampled digital **signals**, not already-decoded SPI bytes. Convert the export so that each row contains the full state of all four lines. Map the original channel names, convert time to nanoseconds, use `0` or `1` for logic, and order rows by time. Include one baseline row with CS inactive before the first transaction. Use the same CSV format for uniform samples or transitions:

```csv
time_ns,cs,sck,mosi,miso
0,1,0,0,0
1000,0,0,0,0
1150,0,0,1,0
1500,0,1,1,0
```

This is a normalized interchange format, not a proprietary analyzer import. Use a sampling rate high enough to distinguish data transitions from SCK edges. Up to 250,000 data rows or 16 MiB per file, whichever is reached first.

## What the system checks

| Finding | Meaning and next check |
|---|---|
| Incomplete byte / no sampled bits | CS released before an expected full byte, capture stopped, or configuration is wrong. Some valid protocols use word sizes other than 8 bits. |
| Clock not idle at CS assertion | Compare the observed idle SCK level with the chosen mode. |
| CS and SCK changed together | The capture cannot establish their ordering. Inspect at higher resolution. |
| Data changed on sample edge | Check SPI mode and capture resolution before blaming the circuit. A single sampled row cannot prove a setup/hold violation. |
| Clock pulse below threshold | Enable the limit only when its value is meaningful for the device and capture resolution. |
| Capture lost events / CS still active | The frame is incomplete. Lower the source clock or improve the capture method. |

The clock value estimates SCK from the median of up to 2,048 intervals between sampling edges in the frame. It is unavailable when fewer than two usable sampling edges exist. The waveform and bytes are each capped at 4,096 entries per frame; the latest 200 frames are retained for inspection and export. The counters cover the session, not just retained frames. Reported loss counts are based on the Arduino queue and cannot detect every edge that the hardware never sampled. Uno `micros()` timestamps have ~4 µs granularity, and USB/serial does not preserve signal timing by itself; the original board timestamps do.

## Architecture and project explanation

```
Simulation / signal CSV / Arduino USB serial
           ↓ timestamped CS, SCK, MOSI, MISO states
State machine: CS boundaries → configured SCK sample edge → TX/RX bytes
           ↓
Rule-based diagnostics → transaction table, timing plot, and report CSV
```

**What makes it intelligent?** It evaluates frame boundaries, clock polarity and pulse width, data transitions, and reported loss automatically. The system uses explainable rules, not AI or machine learning. It does not automatically identify SPI mode or infer command/register meanings for a particular peripheral.

**Files:** `index.html` is the dashboard, `app.js` manages sources and display, `engine.js` decodes the bus, `firmware/` contains the two sketches, `samples/` holds a reference capture, and `tests/` contains automated tests.

**Run the decoder tests:** With Node.js installed, run `node tests/engine.test.js`. The optional browser test needs Playwright and Chromium (`npm install --no-save playwright`, `npx playwright install chromium`, then `node tests/browser.test.js`). It uses a simulated serial port, not a physical probe.

**Verification:** 27 decoder tests and three Chromium browser test flows passed: demo and waveform selection, CSV import/export, and simulated serial capture and recovery. The included Arduino sketches have not been built in Arduino IDE or verified on physical boards.

### References

- [Microchip: SPI sampling modes](https://onlinedocs.microchip.com/oxy/GUID-22527069-B4D6-49B9-BACC-3AF1C52EB48C-en-US-21/GUID-0E901CC4-8D8D-458D-8FF5-8898F0C41259.html)
- [Arduino Uno R3 pinout](https://content.arduino.cc/assets/A000066-full-pinout.pdf)
- [Chrome: Web Serial API](https://developer.chrome.com/docs/capabilities/serial)
