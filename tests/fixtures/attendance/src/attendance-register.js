export function createAttendanceRegister() {
    const students = new Set();
    const attendance = new Map();

    return {
        registerStudent(studentId) {
            if (typeof studentId !== 'string' || studentId.trim() === '') {
                throw new TypeError('Student ID must be a non-empty string.');
            }
            if (students.has(studentId)) {
                throw new Error(`Student ${studentId} is already registered.`);
            }
            students.add(studentId);
        },
        recordAttendance(studentId, date, status) {
            if (!students.has(studentId)) {
                throw new Error(`Student ${studentId} is not registered.`);
            }
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
                throw new TypeError('Date must use YYYY-MM-DD format.');
            }
            if (status !== 'present' && status !== 'absent') {
                throw new TypeError('Status must be present or absent.');
            }
            attendance.set(`${studentId}:${date}`, status);
        },
        getAttendance(studentId, date) {
            return attendance.get(`${studentId}:${date}`);
        }
    };
}
