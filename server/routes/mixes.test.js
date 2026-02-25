const request = require('supertest');
const app = require('../server');

describe('Mixes API', () => {
  it('GET /api/mixes returns array', async () => {
    const res = await request(app).get('/api/mixes');
    if (res.statusCode !== 200) throw new Error(`Expected status 200, got ${res.statusCode}`);
    if (!Array.isArray(res.body)) throw new Error('Response body is not an array');
  });
