# SAN Tech - IoT-Based Smart Classroom

A smart classroom dashboard and ESP32 controller for fingerprint access, automatic occupancy counting, automatic lighting and remote monitoring.

## Features
- Fingerprint authentication through an R307 or AS608 sensor
- RFID card registration and entry as a fallback to fingerprint access
- Servo-controlled door that opens for authorized users and closes automatically
- Occupancy increases after a registered fingerprint or RFID card is authorized; the exit IR sensor counts departures
- Automatic relay control turns classroom lights on after attendance and off when the last counted student leaves
- 16×2 I2C LCD occupancy display
- Live web dashboard and event log
- Searchable registered-student directory with admin-only enrollment and removal
- Date-filtered attendance monitoring with CSV export of attending students
- ESP32 Wi-Fi reporting through the Node.js server

## Run the dashboard
1. Install Node.js 18+ and MySQL.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and set the MySQL credentials.
4. Import `schema.sql` into MySQL.
5. Run `npm start`.
6. Open `http://localhost:3000`.

The dashboard remains available in demo mode if MySQL is temporarily unavailable.
The student directory is visible on the dashboard, and student enrollment and removal are available without a password.

## Deploy to Render (demo mode)
The root `render.yaml` configures a free Node.js web service. To deploy it, push this project to a GitHub repository, then in the Render dashboard choose **New > Blueprint** and connect that repository. Render will build with `npm ci` and start the app with `npm start`.

This setup does not provision MySQL. The app runs in demo mode and keeps registrations and attendance in memory, so that data is lost when the service restarts or redeploys. For persistent data, configure a reachable MySQL database and set `DB_HOST`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` in the Render service's environment settings. Do not commit `.env` or database credentials.

After deployment, set `SERVER_BASE_URL` in the ESP32 sketch to the service's public HTTPS URL and upload the firmware. The ESP32 must have internet access to reach Render.

## ESP32 firmware
Open `hardware\esp32-mfrc522\esp32-mfrc522.ino` in Arduino IDE and install these libraries:
- Adafruit Fingerprint Sensor Library
- ArduinoJson
- MFRC522
- LiquidCrystal I2C
- ESP32Servo

Set the Wi-Fi credentials and dashboard IP (`SERVER_BASE_URL`) at the top of the sketch. The ESP32 must be powered on and connected to the same network as the web server.
Open Arduino IDE's Serial Monitor at **115200 baud** to see startup, Wi-Fi, sensor, access, and enrollment diagnostics. Close Serial Monitor before running the serial bridge, because only one program can use the ESP32 serial port at a time.

To register a student, open **Student Management**, enter the student's name and optional student ID, then select fingerprint enrollment or RFID card enrollment. The sensor assigns an available ID automatically. Fingerprint enrollment requires two scans; RFID enrollment saves the UID when the student taps an unregistered card. Enrollment requires the ESP32 firmware to be uploaded and online.
Queued or active enrollment requests expire after 60 seconds. Each fingerprint scan and finger-removal step waits up to 7 seconds; RFID card registration waits up to 30 seconds for a tap. The ESP32 finishes its current sensor wait before polling for the next request.

## Suggested wiring
| Component | ESP32 pin |
|---|---|
| Fingerprint TX/RX | GPIO 17 / GPIO 16 |
| RC522 SDA / SS | GPIO 5 |
| RC522 SCK / MOSI / MISO | GPIO 18 / GPIO 23 / GPIO 19 |
| RC522 RST | GPIO 4 |
| RC522 3.3V / GND | ESP32 3V3 / GND |
| Servo signal | GPIO 13 |
| Exit IR sensor (active-low output) | GPIO 26 |
| Relay signal | GPIO 25 |
| Green access LED | GPIO 32 |
| Red access LED | GPIO 33 |
| Buzzer | GPIO 14 |
| LCD SDA / SCL | GPIO 21 / GPIO 22 |

The green LED and a short high-pitched buzzer tone indicate authorized access. The red LED and a lower-pitched tone indicate denied access or a server connection problem. Both LEDs turn off after 700 ms. Connect each LED through a current-limiting resistor (typically 220–330 Ω). Use a passive buzzer module compatible with 3.3 V GPIO and connect its ground to ESP32 GND; do not connect loads that exceed the ESP32 GPIO current limits directly.
R307/AS608 and relay modules operate at their required supply voltage. Use the common ground and follow module specifications. The servo should use a suitable external 5 V supply.
Power the RC522 from 3.3 V only. Keep the ESP32 and classroom relay/mains wiring isolated.

After a fingerprint or RFID attendance check is authorized, the ESP32 opens the door, increments occupancy, and turns on the lights. The active-low exit IR sensor uses `INPUT_PULLUP` and 60 ms debounce; each exit opens the servo-controlled door for 10 seconds and decreases occupancy when the count is above zero. The exit sensor always opens the door, including when occupancy is already zero. The lights turn off when occupancy reaches zero. Occupancy is held by the ESP32 and starts at zero after a restart.

On **Student Management**, enter the student's name and optional student ID, then select either **Register with fingerprint** or **Register by tapping RFID card**. The RC522 UID is read automatically; no RFID ID needs to be typed. RFID access is checked against the registered card UID, and attendance is recorded for authorized entries.

## Serial bridge
To forward serial JSON events from a device that does not report directly to the server over Wi-Fi, close Arduino Serial Monitor and run:

`npm run bridge -- COM5`

Replace `COM5` with the ESP32 serial port.

Supported bridge input JSON lines:
- `{"type":"access","authorized":true,"fingerprintId":"1"}`
- `{"type":"entry","source":"attendance"}`
- `{"type":"exit","source":"exit_ir"}`

## Team
SAN Tech  
Daniel Niyogushimwa  
Gaetan Twayigize
