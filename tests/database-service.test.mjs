import assert from 'node:assert/strict';
import { rm, stat, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseServiceImpl } from '../nexcode/lib/node/database-service.js';

test('closes databases opened by one-off query execution', async t => {
    const databasePath = path.resolve('nexcode-database-one-off.sqlite');
    await rm(databasePath, { force: true });
    t.after(() => rm(databasePath, { force: true }));
    const service = new DatabaseServiceImpl();

    await service.execute(databasePath, "CREATE TABLE sample(id INTEGER)", true);
    await service.execute(databasePath, "SELECT 'NEXCODE_SQLITE_OK' AS result;", false);

    await rm(databasePath);
});

test('executes SQLite create, insert, and select operations', async t => {
    const databasePath = path.resolve('nexcode-database-smoke.sqlite');
    await rm(databasePath, { force: true });
    t.after(() => rm(databasePath, { force: true }));
    const service = new DatabaseServiceImpl();

    await service.execute(databasePath, 'CREATE TABLE attendance(id INTEGER PRIMARY KEY, student TEXT);', true);
    await service.execute(databasePath, "INSERT INTO attendance(student) VALUES ('Asha');", true);
    const result = await service.execute(databasePath, 'SELECT id, student FROM attendance;', false);

    assert.deepEqual(result, {
        columns: ['id', 'student'],
        rows: [[1, 'Asha']],
        changes: 0
    });
    await service.closeDatabase(databasePath);
});

test('requires approval for mutating CTEs and executes them only after confirmation', async t => {
    const databasePath = path.resolve('nexcode-database-cte.sqlite');
    await rm(databasePath, { force: true });
    t.after(() => rm(databasePath, { force: true }));
    const service = new DatabaseServiceImpl();
    await service.execute(databasePath, 'CREATE TABLE records(id INTEGER PRIMARY KEY, value TEXT);', true);
    await service.execute(databasePath, "INSERT INTO records(value) VALUES ('keep');", true);
    const deleteWithCte = 'WITH target AS (SELECT id FROM records) DELETE FROM records WHERE id IN (SELECT id FROM target);';

    await assert.rejects(service.execute(databasePath, deleteWithCte, false), /read-only allowlist/);
    assert.deepEqual((await service.execute(databasePath, 'SELECT value FROM records;', false)).rows, [['keep']]);
    assert.deepEqual(await service.execute(databasePath, deleteWithCte, true), {
        columns: [],
        rows: [],
        changes: 1
    });
    assert.deepEqual((await service.execute(databasePath, 'SELECT value FROM records;', false)).rows, []);
    await service.closeDatabase(databasePath);
});

test('SQLite authorizer blocks external database attachments and unrestricted pragmas even with mutation approval', async t => {
    const databasePath = path.resolve('nexcode-sqlite-policy.sqlite');
    await rm(databasePath, { force: true });
    t.after(() => rm(databasePath, { force: true }));
    const service = new DatabaseServiceImpl();
    await service.execute(databasePath, 'CREATE TABLE records(id INTEGER);', true);
    await assert.rejects(service.execute(databasePath, "ATTACH DATABASE ':memory:' AS other", true), /not authorized/);
    await assert.rejects(service.execute(databasePath, 'PRAGMA writable_schema=ON', true), /not authorized/);
    assert.ok((await service.execute(databasePath, 'PRAGMA table_info(records)', false)).rows.length > 0);
    assert.deepEqual((await service.execute(databasePath, 'SELECT * FROM records', false)).rows, []);
});

test('read-only queries and rejected writes leave a fresh workspace untouched', async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'SQLite read only '));
    t.after(() => rm(root, { recursive: true, force: true }));
    const file = path.join(root, '.nexcode', 'nexcode.sqlite');
    const service = new DatabaseServiceImpl();
    assert.deepEqual((await service.execute(file, 'SELECT 1', false)).rows, [[1]]);
    await assert.rejects(service.execute(file, 'SELECT * FROM missing', false), /no such table/);
    await assert.rejects(service.execute(file, 'CREATE TABLE t(id)', false), /allowlist/);
    await assert.rejects(stat(path.dirname(file)), { code: 'ENOENT' });
});
