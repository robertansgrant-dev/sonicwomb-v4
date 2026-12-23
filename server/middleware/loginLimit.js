// Limits wrong admin passwords: after MAX_FAILS wrong tries from one address, that address
// is locked out for LOCK_MINUTES. Kept in memory, so a server restart clears it.

const MAX_FAILS = 3;
const LOCK_MINUTES = 15;
const LOCK_MS = LOCK_MINUTES * 60 * 1000;

const attempts = new Map(); // ip -> { fails, firstFail, lockedUntil }

// Behind Fly.io every request comes from its proxy; the visitor's address is in Fly-Client-IP
function clientIp(req) {
  return req.headers['fly-client-ip'] || req.ip || 'unknown';
}

function forget(now) {
  for (const [ip, a] of attempts) {
    if (a.lockedUntil < now && now - a.firstFail > LOCK_MS) attempts.delete(ip);
  }
}

// Minutes left if this address is locked out, else 0
function lockedFor(ip) {
  const a = attempts.get(ip);
  const left = a ? a.lockedUntil - Date.now() : 0;
  return left > 0 ? Math.ceil(left / 60000) : 0;
}

// Records a wrong password. Returns true when this one triggers the lockout.
function recordFail(ip) {
  const now = Date.now();
  forget(now);
  let a = attempts.get(ip);
  if (!a || now - a.firstFail > LOCK_MS) {
    a = { fails: 0, firstFail: now, lockedUntil: 0 };
    attempts.set(ip, a);
  }
  a.fails += 1;
  if (a.fails >= MAX_FAILS) {
    a.lockedUntil = now + LOCK_MS;
    return true;
  }
  return false;
}

function recordSuccess(ip) {
  attempts.delete(ip);
}

module.exports = { MAX_FAILS, LOCK_MINUTES, clientIp, lockedFor, recordFail, recordSuccess };
