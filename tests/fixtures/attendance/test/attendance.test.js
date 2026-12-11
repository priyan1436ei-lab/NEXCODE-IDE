import assert from 'node:assert/strict';
import test from 'node:test';
import { createAttendanceRegister } from '../src/attendance-register.js';

test('registers a student', () => {
    const register = createAttendanceRegister();

    assert.doesNotThrow(() => register.registerStudent('student-001'));
});

test('rejects a duplicate student ID', () => {
    const register = createAttendanceRegister();
    register.registerStudent('student-001');

    assert.throws(() => register.registerStudent('student-001'), /already registered/);
});

test('records attendance for a registered student', () => {
    const register = createAttendanceRegister();
    register.registerStudent('student-001');

    register.recordAttendance('student-001', '2026-01-15', 'present');

    assert.equal(register.getAttendance('student-001', '2026-01-15'), 'present');
});

test('rejects attendance for an unknown student', () => {
    const register = createAttendanceRegister();

    assert.throws(
        () => register.recordAttendance('student-404', '2026-01-15', 'present'),
        /not registered/
    );
});
