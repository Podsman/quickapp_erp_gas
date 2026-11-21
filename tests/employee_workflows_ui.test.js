const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

test('desktop and mobile login provide a one-time TOTP challenge step', () => {
    const auth = read('js_module_auth.html');
    const desktop = read('view_auth.html');
    const mobile = read('layout_mobile.html');

    assert.match(desktop, /id="loginOtpCode"/);
    assert.match(mobile, /id="mobLoginOtpCode"/);
    assert.match(mobile, /MobileApp\.submitMobileOtp\(\)/);
    assert.match(auth, /res\.requiresTwoFactor/);
    assert.match(auth, /verifyUserLoginTotp\(pendingLoginChallengeId, code\)/);
    assert.match(auth, /function cancelLoginOtp\(\)/);
});

test('employee security controls use server APIs and do not expose a PIN default', () => {
    const employee = read('js_module_employee.html');
    const modal = read('modal_employee.html');
    const pos = read('js_module_retail_pos.html');

    assert.match(employee, /\.savePosManagerPin\(token, pin\)/);
    assert.match(employee, /\.userAccessBeginTotpEnrollment\(token\)/);
    assert.match(employee, /\.userAccessConfirmTotpEnrollment\(token, code\)/);
    assert.match(employee, /\.userAccessDisableTotp\(token, code\)/);
    assert.match(employee, /\.userAccessAdminResetTotp\(token, username\)/);
    assert.doesNotMatch(modal, /id="secPosPinInput"[^>]*value=/);
    assert.doesNotMatch(pos, /rpos_manager_pin|POS_SECURITY_PIN|MANAGER_PIN|8888/);
    assert.match(pos, /\.verifyPosManagerPin\(token, rposEnteredPin\)/);
});

test('attendance UI imports configured CSV records and removes simulated attendance results', () => {
    const employee = read('js_module_employee.html');
    const modal = read('modal_employee.html');

    assert.match(modal, /Module 1 — Hồ sơ máy\/adapter/);
    assert.match(modal, /Module 2 — Ánh xạ CSV/);
    assert.match(modal, /id="attendanceCsvFile"/);
    assert.match(modal, /id="attendanceOvertimeMultiplier"/);
    assert.match(employee, /\.initializeEmployeeAttendanceSheets\(/);
    assert.match(employee, /\.saveEmployeeAttendanceConfig\(/);
    assert.match(employee, /\.importEmployeeAttendance\(/);
    assert.match(employee, /\.getEmployeeAttendanceMonth\(/);
    assert.match(employee, /\.lockEmployeeAttendanceMonth\(/);
    assert.doesNotMatch(employee, /148 lượt quẹt|Đang kết nối máy chấm công FaceID/);
});
