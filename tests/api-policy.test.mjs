import test from 'node:test';
import assert from 'node:assert/strict';
import { validateApiRequest, readBoundedResponse } from '../nexcode/lib/browser/api-policy.js';

test('rejects insecure credentials on nonlocal API endpoints', () => {
    assert.throws(() => validateApiRequest('http://example.invalid', {Authorization:'Bearer test'}), /require HTTPS/);
    assert.throws(() => validateApiRequest('https://user:pass@example.invalid', {}), /without embedded credentials/);
    assert.equal(validateApiRequest('http://127.0.0.1:1234', {'X-Api-Key':'local'}).hostname,'127.0.0.1');
    assert.equal(validateApiRequest('https://example.invalid', {Authorization:'Bearer test'}).protocol,'https:');
});

test('bounds streamed response bytes and decodes Unicode', async () => {
    assert.equal(await readBoundedResponse(new Response('Tamil தமிழ்'), 100), 'Tamil தமிழ்');
    await assert.rejects(readBoundedResponse(new Response('123456'), 5), /inspection limit/);
});
