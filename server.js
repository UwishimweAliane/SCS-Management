require("dotenv").config();
const express = require("express");
const cors = require("cors");
const mysql = require("mysql2/promise");
const path = require("path");
const { randomUUID } = require("crypto");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));
app.get("/app.js", (req, res, next) => {
  res.sendFile(path.join(__dirname, "app.js"), error => {
    if (error) next(error);
  });
});
app.get("/style.css", (req, res, next) => {
  res.sendFile(path.join(__dirname, "style.css"), error => {
    if (error) next(error);
  });
});

const pool = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "smart_classroom",
  waitForConnections: true,
  connectionLimit: 10
});

let databaseAvailable = false;
let state = { occupancy: 0, door: "Locked", lights: "Off", lastUpdate: new Date() };
let events = [
  { type: "system", title: "System ready", detail: "Smart classroom monitoring started", time: new Date().toISOString() }
];
let students = [];
let attendance = [];
const enrollmentJobs = new Map();
const ENROLLMENT_TIMEOUT_MS = 60 * 1000;

function expireStaleEnrollmentJobs(now = Date.now()) {
  for (const job of enrollmentJobs.values()) {
    if (!["queued", "capturing"].includes(job.status) || now - job.createdAt <= ENROLLMENT_TIMEOUT_MS) continue;
    const wasQueued = job.status === "queued";
    job.status = "expired";
    job.message = wasQueued
      ? "Enrollment request expired because the ESP32 did not respond."
      : "ESP32 enrollment timed out. Check the sensor, then try again.";
  }
}

async function loadAttendanceRecords() {
  try {
    const [rows] = await pool.query(
      "SELECT id, student_code AS studentId, student_name AS name, fingerprint_id AS fingerprintId, rfid_uid AS rfidUid, entry_time AS time, 'Present' AS status FROM attendance_records ORDER BY entry_time DESC"
    );
    attendance = rows;
  } catch {
    // Demo mode: keep attendance in memory until MySQL is available.
  }
}

async function loadRegisteredStudents() {
  try {
    const [rows] = await pool.query(
      "SELECT id, student_name AS name, student_code AS studentId, fingerprint_id AS fingerprintId, rfid_uid AS rfidUid, registered_at AS registeredAt FROM students ORDER BY id DESC"
    );
    students = rows;
    databaseAvailable = true;
  } catch {
    // Demo mode: keep registrations in memory until MySQL is available.
  }
}

async function prepareDatabase() {
  try {
    const [studentTables] = await pool.query("SHOW TABLES LIKE 'students'");
    if (studentTables.length) {
      await pool.query("ALTER TABLE students MODIFY fingerprint_id VARCHAR(80) NULL");
      const [studentColumns] = await pool.query("SHOW COLUMNS FROM students LIKE 'rfid_uid'");
      if (!studentColumns.length) {
        await pool.query("ALTER TABLE students ADD COLUMN rfid_uid VARCHAR(80) NULL");
      }
      const [studentIndexes] = await pool.query("SHOW INDEX FROM students WHERE Key_name = 'uq_students_rfid_uid'");
      if (!studentIndexes.length) {
        await pool.query("CREATE UNIQUE INDEX uq_students_rfid_uid ON students(rfid_uid)");
      }
    }

    const [attendanceTables] = await pool.query("SHOW TABLES LIKE 'attendance_records'");
    if (attendanceTables.length) {
      await pool.query("ALTER TABLE attendance_records MODIFY fingerprint_id VARCHAR(80) NULL");
      const [attendanceColumns] = await pool.query("SHOW COLUMNS FROM attendance_records LIKE 'rfid_uid'");
      if (!attendanceColumns.length) {
        await pool.query("ALTER TABLE attendance_records ADD COLUMN rfid_uid VARCHAR(80) NULL");
      }
    }
    await Promise.all([loadRegisteredStudents(), loadAttendanceRecords()]);
  } catch (error) {
    databaseAvailable = false;
    if (error.code !== "ECONNREFUSED" && error.code !== "ER_BAD_DB_ERROR") {
      console.error(`Could not prepare smart-classroom database: ${error.message}`);
    }
  }
}
prepareDatabase();

function nextStudentCode() {
  const existing = new Set(students.map(student => student.studentId));
  let suffix = 1;
  while (existing.has(`STU-${String(suffix).padStart(3, "0")}`)) suffix++;
  return `STU-${String(suffix).padStart(3, "0")}`;
}

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    databaseAvailable = true;
    res.json({ status: "ok", database: "connected" });
  } catch (error) {
    databaseAvailable = false;
    res.status(503).json({ status: "error", database: "disconnected", error: error.message });
  }
});

app.post("/api/admin/session", (req, res) => {
  res.json({ authenticated: true });
});

app.get("/api/admin/session", (req, res) => {
  res.json({ authenticated: true });
});

app.delete("/api/admin/session", (req, res) => {
  res.json({ status: "ok" });
});

app.get("/api/dashboard", (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const todayAttendance = new Set(
    attendance
      .filter(record => new Date(record.time).toISOString().slice(0, 10) === today)
      .map(record => record.studentId || record.fingerprintId)
  ).size;
  res.json({
    ...state,
    database: databaseAvailable ? "connected" : "demo",
    authorizedUsers: students.length,
    deniedAttempts: events.filter(event => event.type === "denied").length,
    todayEntries: todayAttendance
  });
});

app.get("/api/state", (req, res) => res.json(state));

app.post("/api/device/state", (req, res) => {
  state = {
    occupancy: Math.max(0, Number(req.body.occupancy ?? state.occupancy)),
    door: req.body.door === "Open" ? "Open" : "Locked",
    lights: req.body.occupancy > 0 ? "On" : "Off",
    lastUpdate: new Date()
  };
  res.json({ status: "ok", state });
});

app.post("/api/access", (req, res) => {
  const fingerprintId = String(req.body.fingerprintId || "").trim();
  const rfidUid = String(req.body.rfidUid || "").trim().toUpperCase();
  const student = rfidUid
    ? students.find(item => String(item.rfidUid || "").toUpperCase() === rfidUid)
    : students.find(item => item.fingerprintId === fingerprintId);
  const authorized = Boolean(student) && (Boolean(rfidUid) || req.body.authorized === true);
  const event = {
    type: authorized ? "authorized" : "denied",
    title: authorized ? "Authorized entry" : `${rfidUid ? "RFID" : "Fingerprint"} denied`,
    detail: authorized
      ? `${student.name} · ${rfidUid ? `RFID ${rfidUid}` : `Fingerprint ID ${fingerprintId}`}`
      : (rfidUid ? `RFID card ${rfidUid} is not registered` : (fingerprintId ? `Fingerprint ID ${fingerprintId} is not registered` : "Unknown fingerprint")),
    time: new Date().toISOString()
  };
  events.unshift(event);
  events = events.slice(0, 100);
  if (authorized) state.door = "Open";
  if (authorized) {
    const record = {
      id: attendance.length ? Math.max(...attendance.map(record => record.id)) + 1 : 1,
      studentId: student.studentId,
      name: student.name,
      fingerprintId: student.fingerprintId || null,
      rfidUid: student.rfidUid || null,
      time: new Date().toISOString(),
      status: "Present"
    };
    attendance.unshift(record);
    pool.query(
      "INSERT INTO attendance_records(student_code, student_name, fingerprint_id, rfid_uid, entry_time) VALUES(?,?,?,?,?)",
      [record.studentId, record.name, record.fingerprintId, record.rfidUid, record.time]
    ).catch(error => {
      if (error.code !== "ER_NO_SUCH_TABLE") console.error(error.message);
    });
  }
  res.json({ status: "ok", authorized, event, door: state.door, student: student || null });
});

app.get("/api/attendance", (req, res) => res.json(attendance));

app.get("/api/students", (req, res) => res.json(students));

app.post("/api/enrollment/start", (req, res) => {
  const name = String(req.body.name || "").trim();
  const studentId = String(req.body.studentId || "").trim();
  const method = String(req.body.method || "");
  if (!name) return res.status(400).json({ error: "Student name is required" });
  if (!["fingerprint", "rfid"].includes(method)) return res.status(400).json({ error: "Choose fingerprint or RFID registration" });
  if (studentId && students.some(student => student.studentId === studentId)) {
    return res.status(409).json({ error: "This student ID is already registered" });
  }
  expireStaleEnrollmentJobs();
  const existingJob = Array.from(enrollmentJobs.values()).find(
    job => ["queued", "capturing"].includes(job.status)
  );
  if (existingJob) return res.status(409).json({ error: "Another student enrollment is already in progress" });

  const job = {
    id: randomUUID(),
    name,
    studentId: studentId || nextStudentCode(),
    method,
    status: "queued",
    message: `Waiting for the ESP32 ${method === "rfid" ? "RFID reader" : "fingerprint sensor"}...`,
    createdAt: Date.now()
  };
  enrollmentJobs.set(job.id, job);
  while (enrollmentJobs.size > 50) enrollmentJobs.delete(enrollmentJobs.keys().next().value);
  res.status(202).json({ jobId: job.id, status: job.status });
});

app.get("/api/enrollment/:jobId", (req, res) => {
  const job = enrollmentJobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: "Enrollment request not found" });
  expireStaleEnrollmentJobs();
  res.json(job);
});

app.get("/api/device/enrollment/next", (req, res) => {
  expireStaleEnrollmentJobs();
  const job = Array.from(enrollmentJobs.values()).find(item => item.status === "queued");
  if (!job) return res.json({ job: null });
  job.status = "capturing";
  job.message = "ESP32 connected. Preparing the fingerprint sensor...";
  res.json({ job: { id: job.id, name: job.name, method: job.method } });
});

app.post("/api/device/enrollment/:jobId/status", (req, res) => {
  const job = enrollmentJobs.get(req.params.jobId);
  if (!job || job.status !== "capturing") return res.status(404).json({ error: "Enrollment request is no longer active" });
  job.message = String(req.body.message || "Student registration in progress").slice(0, 180);
  res.json({ status: "ok" });
});

app.post("/api/device/enrollment/:jobId/complete", async (req, res) => {
  const job = enrollmentJobs.get(req.params.jobId);
  if (!job || job.status !== "capturing") return res.status(404).json({ error: "Enrollment request is no longer active" });
  if (req.body.success === false) {
    job.status = "failed";
    job.message = String(req.body.message || "Fingerprint enrollment failed").slice(0, 180);
    return res.json({ status: "failed", message: job.message });
  }
  const fingerprintId = job.method === "fingerprint" ? Number(req.body.fingerprintId) : null;
  const rfidUid = job.method === "rfid" ? String(req.body.rfidUid || "").trim().toUpperCase() : null;
  if (job.method === "fingerprint" && (!Number.isInteger(fingerprintId) || fingerprintId < 1 || fingerprintId > 127)) {
    job.status = "failed";
    job.message = "The sensor returned an invalid fingerprint ID.";
    return res.status(400).json({ error: job.message });
  }
  if (job.method === "rfid" && !/^(?:[0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$/.test(rfidUid || "")) {
    job.status = "failed";
    job.message = "The RFID reader returned an invalid card UID.";
    return res.status(400).json({ error: job.message });
  }
  if (students.some(student =>
    job.method === "fingerprint"
      ? student.fingerprintId === String(fingerprintId)
      : String(student.rfidUid || "").toUpperCase() === rfidUid
  )) {
    job.status = "failed";
    job.message = `This ${job.method === "rfid" ? "RFID card" : "fingerprint"} is already registered.`;
    return res.status(409).json({ error: job.message });
  }

  const student = {
    id: students.length ? Math.max(...students.map(item => item.id)) + 1 : 1,
    name: job.name,
    fingerprintId: fingerprintId === null ? null : String(fingerprintId),
    rfidUid,
    studentId: job.studentId,
    registeredAt: new Date().toISOString()
  };
  if (databaseAvailable) {
    try {
      const [result] = await pool.query(
        "INSERT INTO students(student_name, student_code, fingerprint_id, rfid_uid) VALUES(?,?,?,?)",
        [student.name, student.studentId, student.fingerprintId, student.rfidUid]
      );
      student.id = result.insertId;
    } catch (error) {
      job.status = "failed";
      job.message = error.code === "ER_DUP_ENTRY"
        ? "That student ID or access credential is already registered."
        : "Could not save this student to the database.";
      console.error(`Could not save fingerprint enrollment: ${error.message}`);
      return res.status(503).json({ error: job.message });
    }
  }
  students.unshift(student);
  job.status = "complete";
  job.fingerprintId = student.fingerprintId;
  job.rfidUid = student.rfidUid;
  job.student = student;
  job.message = `${student.name} was registered successfully.`;
  res.json({ status: "ok", student });
});

app.post("/api/students", async (req, res) => {
  const name = String(req.body.name || "").trim();
  const fingerprintId = String(req.body.fingerprintId || "").trim();
  const studentId = String(req.body.studentId || "").trim();
  if (!name || !fingerprintId) {
    return res.status(400).json({ error: "Student name and fingerprint ID are required" });
  }
  if (students.some(student => student.fingerprintId === fingerprintId)) {
    return res.status(409).json({ error: "This fingerprint ID is already registered" });
  }
  if (studentId && students.some(student => student.studentId === studentId)) {
    return res.status(409).json({ error: "This student ID is already registered" });
  }
  const student = {
    id: students.length ? Math.max(...students.map(item => item.id)) + 1 : 1,
    name,
    fingerprintId,
    studentId: studentId || `STU-${String(students.length + 1).padStart(3, "0")}`,
    registeredAt: new Date().toISOString()
  };
  students.unshift(student);
  try {
    await pool.query(
      "INSERT INTO students(student_name, student_code, fingerprint_id) VALUES(?,?,?)",
      [student.name, student.studentId, student.fingerprintId]
    );
  } catch (error) {
    if (error.code !== "ER_NO_SUCH_TABLE") console.error(error.message);
  }
  res.status(201).json(student);
});

app.delete("/api/students/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!students.some(student => student.id === id)) return res.status(404).json({ error: "Student not found" });
  if (databaseAvailable) {
    try {
      await pool.query("DELETE FROM students WHERE id=?", [id]);
    } catch (error) {
      console.error(`Could not delete student ${id} from the database: ${error.message}`);
      return res.status(503).json({ error: "Student was not deleted because the database request failed" });
    }
  }
  students = students.filter(student => student.id !== id);
  res.json({ status: "ok", storage: databaseAvailable ? "database" : "demo" });
});

app.post("/api/occupancy/:action", (req, res) => {
  const action = req.params.action;
  if (!["entry", "exit"].includes(action)) return res.status(400).json({ error: "Action must be entry or exit" });
  state.occupancy = action === "entry"
    ? state.occupancy + 1
    : Math.max(0, state.occupancy - 1);
  state.lights = state.occupancy > 0 ? "On" : "Off";
  state.lastUpdate = new Date();
  events.unshift({
    type: action,
    title: action === "entry" ? "Student entered" : "Student exited",
    detail: `Occupancy: ${state.occupancy}`,
    time: state.lastUpdate.toISOString()
  });
  events = events.slice(0, 100);
  res.json({ status: "ok", state });
});

app.post("/api/door/:action", (req, res) => {
  if (!["open", "close"].includes(req.params.action)) return res.status(400).json({ error: "Invalid door action" });
  state.door = req.params.action === "open" ? "Open" : "Locked";
  state.lastUpdate = new Date();
  res.json({ status: "ok", state });
});

app.post("/api/lights/:action", (req, res) => {
  if (!["on", "off"].includes(req.params.action)) return res.status(400).json({ error: "Invalid light action" });
  state.lights = req.params.action === "on" ? "On" : "Off";
  state.lastUpdate = new Date();
  res.json({ status: "ok", state });
});

app.get("/api/events", (req, res) => res.json(events));

app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  const publicIndex = path.join(__dirname, "public", "index.html");
  res.sendFile(publicIndex, error => {
    if (!error) return;
    if (error.code !== "ENOENT") return next(error);
    res.sendFile(path.join(__dirname, "index.html"), next);
  });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`SAN Tech Smart Classroom running at http://localhost:${port}`));
