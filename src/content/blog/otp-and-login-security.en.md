---
title: "Secure OTP and login: what protects a six-digit code?"
date: "2026-12-22"
description: "Create, store and verify one-time codes properly with Redis, limit attempts, avoid revealing who has an account, and manage login sessions you can revoke."
tags: ["Node.js", "Redis", "Security", "Authentication", "System Design"]
---

> This post presents a reference design. The application, numbers and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A ticket booking app needs to verify an email address at sign-up. The flow looks simple: create a 6-digit code, email it, and have the user type it in.

But six digits only give 1,000,000 possibilities. For a computer, that is a small number. The safety of an OTP therefore comes not from the code itself but from **the limits around it**:

- How long does the code live?
- How many wrong attempts are allowed?
- How many codes can be requested?
- Can a code be used again?
- Do the responses reveal who already has an account?

## 2. Creating and storing the code

```js
const digest = (challengeId, code) =>
  createHmac('sha256', OTP_KEY).update(`${challengeId}:${code}`).digest('hex');

async function createChallenge({ email, purpose }) {
  const challengeId = randomUUID();
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const key = `challenge:${challengeId}`;

  await redis
    .multi()
    .hset(key, { email, purpose, digest: digest(challengeId, code), attempts: 0 })
    .expire(key, 300)
    .exec();

  await emailQueue.add({ to: email, template: 'otp', code });
  return challengeId; // the client keeps this and never receives the OTP
}
```

**Use a cryptographic random generator.** `randomInt` from the `crypto` module is made for this. `Math.random` is not, because its output can be predicted.

**Store an HMAC, not the code.** A plain hash is not enough: with only a million possibilities, anyone who can read Redis could try them all in an instant. An HMAC also needs a key that lives outside Redis.

**Tie the code to a purpose.** A code for verifying an email must not work for resetting a password. The `purpose` field ensures that.

**Send email through a queue.** The user does not have to wait for the mail server. The queue does contain the plain code, so it needs protecting too, and jobs must be deleted once sent.

## 3. Verifying in a single step

Verifying an OTP involves several things: read the code, count the attempt, compare, then delete. With separate commands, two parallel requests could both slip past the limit or both use the same code.

Redis runs a Lua script as a whole, with no other command in between:

```js
const VERIFY = `
  local c = redis.call('HMGET', KEYS[1], 'digest', 'purpose', 'email')
  if not c[1] then return false end

  local attempts = redis.call('HINCRBY', KEYS[1], 'attempts', 1)
  if attempts > tonumber(ARGV[3]) then
    redis.call('DEL', KEYS[1])
    return false
  end

  if c[1] ~= ARGV[1] or c[2] ~= ARGV[2] then return false end

  redis.call('DEL', KEYS[1])
  return c[3]
`;

// Returns the verified email, or null
const verifyChallenge = ({ challengeId, code, purpose }) =>
  redis.eval(VERIFY, 1, `challenge:${challengeId}`, digest(challengeId, code), purpose, 5);
```

This guarantees three things at once:

1. At most 5 attempts per code.
2. A correct code is deleted immediately, so it works only once.
3. The email comes from data stored on the server, not from the request. Nobody can verify one address and sign up with another.

Every failure returns the same result: "The code is wrong or has expired".

## 4. Limiting how many codes are sent

A 5-attempt limit is pointless if new codes can be requested endlessly. Unlimited sending also floods other people's inboxes and costs money.

```js
async function allow(key, limit, windowSeconds) {
  const results = await redis
    .multi()
    .set(key, 0, 'EX', windowSeconds, 'NX') // only created if missing
    .incr(key)
    .exec();
  return results[1][1] <= limit;
}
```

Putting both commands in a `MULTI` avoids a counter that is incremented but never expires, which would block the user forever.

Suppose we allow 5 codes per hour per email, with 5 attempts each. An attacker gets at most 25 guesses per hour out of a million possibilities, or about 0.0025%.

It is best to limit along several dimensions:

| By | Stops | Weakness on its own |
|---|---|---|
| Email | Targeting one person | An attacker can get someone else blocked on purpose |
| IP address | One source trying many emails | Many people share an IP, and attackers can change theirs |
| Whole system | Distributed attacks, runaway costs | Too coarse; best for alerts and shedding load |

## 5. Don't reveal who has an account

"This email is already in use" is convenient, but it also lets strangers find out who your customers are.

A more discreet approach is to always give the same answer: "If the address is valid, we have sent instructions". The difference is in the email:

- No account yet: a verification code.
- Existing account: a notice with a login link.

This is a trade-off with user experience. For a public forum, revealing that an email exists may not matter. For a medical or financial app, simply having an account is sensitive information.

## 6. Logging in

```js
async function login({ email, password, ip }) {
  const allowed =
    (await allow(`login:ip:${ip}`, 30, 600)) && (await allow(`login:email:${email}`, 10, 600));
  if (!allowed) throw new TooManyAttempts();

  const user = await users.findOne({ email, status: 'active' });

  // Always compare, so response time does not reveal whether the account exists
  const matches = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !matches) throw new InvalidCredentials();

  return createSession(user._id);
}
```

`email` and `password` must be checked to be strings before they reach this function. If a client sends an object, it could become a MongoDB query operator.

`DUMMY_HASH` is a valid hash with the same cost factor. Without it, unknown accounts get a noticeably faster answer, and that difference is enough to detect them.

Bcrypt only uses the first 72 bytes of a password. Limit the length at sign-up, or use Argon2id for new systems.

## 7. Sessions you can revoke

```js
async function createSession(userId) {
  const token = randomBytes(32).toString('base64url');
  await sessions.insertOne({
    _id: createHash('sha256').update(token).digest('hex'),
    userId,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  return token; // sent in an HttpOnly, Secure, SameSite=Lax cookie
}
```

The database only holds a hash of the token. If the data is stolen, the hash cannot be used to log in. SHA-256 is enough here because the token has 256 random bits, unlike a 6-digit code.

| | Server-side session | Self-contained JWT |
|---|---|---|
| Immediate revocation | Easy, delete the record | Hard, needs a blocklist |
| Cost per request | One lookup | Signature check only |
| Good fit | Ordinary web apps | Many services, short-lived tokens |

If every request reads the user from the database anyway, most of the JWT's advantage is gone.

When a password changes, delete the other sessions. `SameSite=Lax` greatly reduces CSRF risk, but operations that change data should still check `Origin` or use a CSRF token.

## 8. Where does CAPTCHA fit?

A CAPTCHA makes automation more expensive, but it **does not replace** attempt limits. I use it as an extra step that only appears when something looks unusual, such as after a few failures.

- The result must be verified on the server.
- Decide in advance whether to allow or block when the CAPTCHA service is down.
- There must be an option for people who use screen readers.

## 9. Log the right things

**Do log:** event type, user ID, time, IP and result.

**Never log:** OTPs, passwords, tokens or the full body of a login request. Logs are often kept for a long time and can be read by more people than the database.

## 10. Scenarios to test

| Scenario | Expected result |
|---|---|
| 5 wrong attempts, then a correct one | Rejected |
| Reusing a code that already succeeded | Rejected |
| Two requests send the same correct code | Only one succeeds |
| Using an email verification code to reset a password | Rejected |
| Logging in with an unknown email | Same message, similar timing |
| Changing the password | Other sessions stop working |

## 11. Pros and cons

**Pros:** clear limits, safe under parallel requests, and leaked data is hard to reuse.

**Cons:** it depends on Redis, adds state to manage, and real users are occasionally blocked by mistake.

OTPs have limits of their own: users can still be tricked into typing a code into a fake site. Passkeys resist this kind of phishing because they are tied to the real domain, and they are well worth considering for new systems. If you don't want to run this yourself, an established identity service is often safer than writing your own.

## Summary

1. An OTP is safe because of its limits, not its length.
2. Check, count and delete the code in one atomic operation.
3. Limit both attempts and sends.
4. Give the same answer for every failure.
5. Sessions must be revocable.
6. Keep secrets out of logs.
