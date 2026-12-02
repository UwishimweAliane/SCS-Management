CREATE DATABASE IF NOT EXISTS smart_classroom;
USE smart_classroom;

CREATE TABLE IF NOT EXISTS classroom_state (
  id TINYINT PRIMARY KEY,
  occupancy INT NOT NULL DEFAULT 0,
  door_status VARCHAR(16) NOT NULL DEFAULT 'Locked',
  light_status VARCHAR(16) NOT NULL DEFAULT 'Off',
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

INSERT IGNORE INTO classroom_state(id, occupancy, door_status, light_status)
VALUES (1, 0, 'Locked', 'Off');

CREATE TABLE IF NOT EXISTS students (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_name VARCHAR(150) NOT NULL,
  student_code VARCHAR(80),
  fingerprint_id VARCHAR(80) NULL,
  rfid_uid VARCHAR(40) NULL,
  UNIQUE KEY uq_students_fingerprint_id (fingerprint_id),
  UNIQUE KEY uq_students_rfid_uid (rfid_uid),
  registered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS access_events (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  event_type VARCHAR(16) NOT NULL,
  fingerprint_id VARCHAR(80),
  authorized BOOLEAN NOT NULL,
  event_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_access_event_time (event_time)
);

CREATE TABLE IF NOT EXISTS occupancy_events (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  event_type VARCHAR(16) NOT NULL,
  occupancy INT NOT NULL,
  event_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_occupancy_event_time (event_time)
);

CREATE TABLE IF NOT EXISTS attendance_records (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  student_code VARCHAR(80),
  student_name VARCHAR(150) NOT NULL,
  fingerprint_id VARCHAR(80) NULL,
  rfid_uid VARCHAR(40) NULL,
  entry_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_attendance_entry_time (entry_time)
