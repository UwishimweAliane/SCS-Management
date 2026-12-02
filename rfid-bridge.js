const { SerialPort } = require("serialport");

const portPath = process.argv[2] || process.env.ESP32_PORT;
if (!portPath) {
  console.error("Specify the ESP32 serial port, for example: npm run bridge -- COM5");
  process.exit(1);
}

const port = new SerialPort({ path: portPath, baudRate: 115200 });
let pending = "";
let queue = Promise.resolve();

port.on("open", () => console.log(`Smart classroom bridge listening on ${portPath} at 115200 baud`));
port.on("error", error => {
  console.error(`Serial port ${portPath}: ${error.message}`);
  process.exitCode = 1;
});

port.on("data", chunk => {
  pending += chunk.toString("utf8");
  const lines = pending.split(/\r?\n/);
  pending = lines.pop() || "";
  for (const line of lines) {
    const text = line.trim();
    if (!text) continue;
    queue = queue
      .then(() => forwardLine(text))
      .catch(error => console.error(`Could not submit device data: ${error.message}`));
  }
});

async function forwardLine(text) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    console.log(text);
    return;
  }

  let endpoint = "/api/device/state";
  if (payload.type === "access") endpoint = "/api/access";
  if (payload.type === "entry") endpoint = "/api/occupancy/entry";
  if (payload.type === "exit") endpoint = "/api/occupancy/exit";

  const response = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}${endpoint}`, {
    method: "POST",
    headers: {"Content-Type":"application/json"},
    body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!response.ok) console.error(result.error || response.statusText);
  else console.log(`Forwarded ${payload.type || "state"} to the smart classroom server`);
}
