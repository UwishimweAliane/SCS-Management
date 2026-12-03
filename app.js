const $ = id => document.getElementById(id);
let adminAuthenticated = true;
const api = async (url, options = {}) => {
  const {headers = {}, ...requestOptions} = options;
  const response = await fetch('/api' + url, {
    headers: {
      'Content-Type':'application/json',
      ...headers
    },
    ...requestOptions
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data;
};
function updateAdminView() {
  if ($('adminLoginPanel')) $('adminLoginPanel').hidden = true;
  if ($('adminControls')) $('adminControls').hidden = false;
}
async function checkAdminSession() {
  try {
    await api('/admin/session');
    adminAuthenticated = true;
    updateAdminView();
    await loadStudents();
  } catch (error) {
    toast(error.message);
  }
}
function toast(message) {
  $('toast').textContent = message;
  $('toast').style.display = 'block';
  setTimeout(() => $('toast').style.display = 'none', 2600);
}
function updateClock() {
  const now = new Date();
  $('clock').textContent = now.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
  $('date').textContent = now.toLocaleDateString([], {weekday:'long', month:'short', day:'numeric'});
  const hour = now.getHours();
  $('period').textContent = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
}
async function refresh() {
  try {
    const [dashboard, events] = await Promise.all([api('/dashboard'), api('/events')]);
    $('studentCount').textContent = dashboard.occupancy;
    $('occupancyLarge').textContent = dashboard.occupancy;
    $('doorStatus').textContent = dashboard.door;
    $('lightStatus').textContent = dashboard.lights;
    $('lightControlStatus').textContent = dashboard.lights.toUpperCase();
    $('doorBadge').textContent = dashboard.door === 'Open' ? 'Access granted' : 'Secure';
    $('doorVisual').textContent = dashboard.door;
    $('authorizedUsers').textContent = dashboard.authorizedUsers;
    $('deniedAttempts').textContent = dashboard.deniedAttempts;
    $('todayEntries').textContent = dashboard.todayEntries;
    $('databaseStatus').textContent = dashboard.database === 'connected' ? 'Connected' : 'Demo mode';
    $('lightIcon').className = 'light-icon ' + dashboard.lights.toLowerCase();
    $('lightVisual').className = 'light-symbol ' + dashboard.lights.toLowerCase();
    $('systemPill').textContent = dashboard.database === 'connected' ? 'System ready' : 'Live demo';
    renderEvents(events);
  } catch (error) {
    toast(error.message);
  }

}
async function loadAttendance() {
  try {
    const records = await api('/attendance');
    const date = $('attendanceDate').value;
    const dateRecords = records.filter(record => localDateKey(record.time) === date);
    const uniqueStudents = new Map();
    dateRecords.forEach(record => {
      const key = record.studentId || record.fingerprintId;
      if (!uniqueStudents.has(key)) uniqueStudents.set(key, record);
    });
    const attendedStudents = Array.from(uniqueStudents.values());
    window.attendedStudentsForExport = attendedStudents;
    $('attendanceToday').textContent = attendedStudents.length;
    $('attendanceTotal').textContent = records.length;
    const query = ($('attendanceSearch')?.value || '').toLowerCase();
    const filtered = attendedStudents.filter(record =>
      `${record.name} ${record.studentId} ${record.fingerprintId || ''} ${record.rfidUid || ''}`.toLowerCase().includes(query)
    );
    $('attendanceTable').innerHTML = filtered.length ? filtered.map(record => `
      <tr>
        <td>${new Date(record.time).toLocaleString([], {dateStyle:'medium', timeStyle:'short'})}</td>
        <td><strong>${escapeHtml(record.name)}</strong></td>
        <td>${escapeHtml(record.studentId)}</td>
        <td>${record.fingerprintId
          ? `Fingerprint ${escapeHtml(record.fingerprintId)}`
          : `RFID ${escapeHtml(record.rfidUid || '')}`}</td>
        <td><span class="attendance-present">${escapeHtml(record.status)}</span></td>
      </tr>`).join('') : '<tr><td colspan="5" class="empty-state">No attendance records found.</td></tr>';
  } catch (error) {
    toast(error.message);
  }
}

function localDateKey(value) {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function exportAttendedStudents() {
  const students = window.attendedStudentsForExport || [];
  if (!students.length) {
    toast('No attended students to export for this date');
    return;
  }
  const lines = [
    ['Attendance date', $('attendanceDate').value, ''],
    ['Student name', 'Student ID', 'Access credential', 'Attendance time'],
    ...students.map(student => [
      student.name,
      student.studentId,
      student.fingerprintId ? `Fingerprint ${student.fingerprintId}` : `RFID ${student.rfidUid || ''}`,
      new Date(student.time).toLocaleString()
    ])
  ];
  const csv = lines.map(row => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = `classroom-attendance-${$('attendanceDate').value}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function loadStudents() {
  try {
    const students = await api('/students');
    $('studentTotal').textContent = students.length;
    const query = ($('studentSearch')?.value || '').toLowerCase();
    const filtered = students.filter(student =>
      `${student.name} ${student.studentId} ${student.fingerprintId || ''} ${student.rfidUid || ''}`.toLowerCase().includes(query)
    );
    $('studentList').innerHTML = filtered.length ? filtered.map(student => `
      <div class="student-row">
        <div class="student-avatar">${escapeHtml(student.name.charAt(0).toUpperCase())}</div>
        <div class="student-copy"><strong>${escapeHtml(student.name)}</strong>
          <small>${escapeHtml(student.studentId)} · ${student.fingerprintId
            ? `Fingerprint ${escapeHtml(student.fingerprintId)}`
              : `RFID ${escapeHtml(student.rfidUid || '')}`} · Registered ${student.registeredAt
                ? new Date(student.registeredAt).toLocaleDateString()
                : 'date unavailable'}</small></div>
        ${adminAuthenticated ? `<button class="delete-student" data-student-id="${student.id}" title="Remove student">Remove</button>` : ''}
      </div>`).join('') : '<div class="empty-state">No registered students found.</div>';
    document.querySelectorAll('.delete-student').forEach(button => {
      button.onclick = async () => {
        if (!confirm(`Remove ${button.closest('.student-row').querySelector('strong').textContent}?`)) return;
        try {
          const result = await api(`/students/${button.dataset.studentId}`, {method:'DELETE'});
          toast(result.storage === 'database' ? 'Student deleted from database' : 'Student removed from demo list only');
          loadStudents();
        } catch (error) { toast(error.message); }
      };
    });
  } catch (error) {
    toast(error.message);
  }
}
async function waitForEnrollment(jobId) {
  const deadline = Date.now() + 65000;
  while (Date.now() < deadline) {
    const job = await api(`/enrollment/${encodeURIComponent(jobId)}`);
    if (job.status === 'complete') return job;
    if (job.status === 'failed' || job.status === 'expired') {
      throw new Error(job.message || 'Fingerprint enrollment failed');
    }
    $('enrollmentStatus').textContent = job.message || 'Waiting for the fingerprint sensor...';
    await new Promise(resolve => setTimeout(resolve, 1200));
  }
  throw new Error('Enrollment timed out. Check that the ESP32 is online, then try again.');
}

if ($('studentForm')) {
  const enroll = async method => {
    const buttons = [$('enrollButton'), $('enrollRfidButton')];
    const button = method === 'rfid' ? $('enrollRfidButton') : $('enrollButton');
    const status = $('enrollmentStatus');
    buttons.forEach(item => { item.disabled = true; });
    button.innerHTML = '<span class="enrollment-spinner" aria-hidden="true"></span> Waiting for sensor…';
    status.className = 'result-box';
    status.textContent = method === 'rfid'
      ? 'Connecting to the ESP32. Get the student’s RFID card ready to tap.'
      : 'Connecting to the ESP32 fingerprint sensor.';
    try {
      const {jobId} = await api('/enrollment/start', {
        method:'POST',
        body:JSON.stringify({
          name:$('studentName').value.trim(),
          studentId:$('studentId').value.trim(),
          method
        })
      });
      const result = await waitForEnrollment(jobId);
      $('studentForm').reset();
      status.className = 'result-box success';
      status.textContent = method === 'rfid'
        ? `${result.student.name} registered with RFID card ${result.student.rfidUid}.`
        : `${result.student.name} registered. Sensor assigned fingerprint ID ${result.student.fingerprintId}.`;
      toast('Student registration complete');
      await Promise.all([loadStudents(), refresh()]);
    } catch (error) {
      status.className = 'result-box denied';
      status.textContent = error.message;
    } finally {
      buttons.forEach(item => { item.disabled = false; });
      button.innerHTML = method === 'rfid'
        ? '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 8a10 10 0 0 1 14 0M8 11a6 6 0 0 1 8 0m-5 3a2 2 0 0 1 2 0M12 16v5m5-7a5 5 0 0 1 1 3"/></svg> Register by tapping RFID card'
        : '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3a8 8 0 0 0-8 8m16 0a8 8 0 0 0-8-8m-8 9a8 8 0 0 0 16 0M8 11a4 4 0 0 1 8 0m-8 3a4 4 0 0 0 8 0m-4-7v2m0 7v5m-4-5v3m8-3v3"/></svg> Register with fingerprint';
    }
  };
  $('studentForm').onsubmit = event => {
    event.preventDefault();
    enroll('fingerprint');
  };
  $('enrollRfidButton').onclick = () => {
    if ($('studentForm').reportValidity()) enroll('rfid');
  };
  $('studentSearch').oninput = loadStudents;
}
if ($('attendanceSearch')) $('attendanceSearch').oninput = loadAttendance;
if ($('attendanceDate')) {
  $('attendanceDate').value = localDateKey(new Date());
  $('attendanceDate').onchange = loadAttendance;
}
if ($('exportAttendance')) $('exportAttendance').onclick = exportAttendedStudents;
function renderEvents(events) {
  $('eventList').innerHTML = events.slice(0, 8).map(event => {
    const icon = event.type === 'authorized' || event.type === 'entry' ? '✓'
      : event.type === 'denied' ? '×' : event.type === 'exit' ? '↗' : '•';
    return `<div class="event ${event.type}"><span class="event-dot ${event.type}">${icon}</span>
      <div class="event-copy"><strong>${escapeHtml(event.title)}</strong>
      <small>${escapeHtml(event.detail)} · ${new Date(event.time).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</small></div></div>`;
  }).join('');
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}

document.querySelectorAll('.nav').forEach(button => button.onclick = () => {
  document.querySelectorAll('.nav').forEach(item => item.classList.remove('active'));
  button.classList.add('active');
  document.querySelectorAll('.page').forEach(page => page.classList.remove('show'));
  $(button.dataset.page).classList.add('show');
  $('heading').textContent = button.dataset.label;
  if (button.dataset.page === 'students') loadStudents();
  if (button.dataset.page === 'attendance') loadAttendance();
});

$('refreshBtn').onclick = refresh;
$('openDoor').onclick = () => control('/door/open', 'Door opened');
$('closeDoor').onclick = () => control('/door/close', 'Door locked');
$('lightOn').onclick = () => control('/lights/on', 'Light switched on');
$('lightOff').onclick = () => control('/lights/off', 'Light switched off');
$('entryBtn').onclick = () => control('/occupancy/entry', 'Entry detected');
$('exitBtn').onclick = () => control('/occupancy/exit', 'Exit detected');
$('clearEvents').onclick = () => {
  $('eventList').innerHTML = '<div class="event"><span class="event-dot">•</span><div class="event-copy"><strong>Activity cleared</strong><small>Waiting for new events</small></div></div>';
};

async function control(url, message) {
  try { await api(url, {method:'POST', body:'{}'}); toast(message); refresh(); }
  catch (error) { toast(error.message); }
}

$('accessForm').onsubmit = async event => {
  event.preventDefault();
  const authorized = $('accessResult').value === 'authorized';
  try {
    const result = await api('/access', {method:'POST', body:JSON.stringify({authorized, fingerprintId:$('fingerprintId').value.trim()})});
    const box = $('accessResultBox');
    box.className = 'result-box ' + (result.student ? 'success' : 'denied');
    box.textContent = result.student
      ? `Fingerprint authorized — ${result.student.name} — door opened.`
      : 'Fingerprint denied — student is not registered — door remains locked.';
    refresh();
  } catch (error) { toast(error.message); }
};

updateClock();
updateAdminView();
checkAdminSession();
setInterval(updateClock, 1000);
refresh();
loadStudents();
loadAttendance();
setInterval(refresh, 5000);
