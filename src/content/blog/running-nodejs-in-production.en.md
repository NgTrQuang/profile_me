---
title: "Running Node.js on a single server: deploys, graceful shutdown, backups and incidents"
date: "2026-12-22"
description: "Split processes by role, reload without downtime using PM2, write meaningful health checks, migrate safely, keep backups that restore, and handle incidents."
tags: ["Node.js", "PM2", "Nginx", "DevOps", "MongoDB"]
---

> This post presents a reference design. The application, numbers and configuration are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A clinic booking app runs on one Linux server, operated by a team of two. There is no Kubernetes and nobody on night duty.

This scale is very common, and it can be run well if four questions have clear answers:

1. Does a new release drop requests that are in progress?
2. When something breaks, who finds out first: us or the customers?
3. If the database is lost, to what point can we recover, and how fast?
4. What should the person on call do first at midnight?

## 2. One process per role

```text
Internet ──▶ [Nginx] ──▶ [api × 2]  ──▶ [MongoDB]
              TLS,          │              ▲
              static files  ▼              │
                         [Redis] ──▶ [worker × 1]
                                     [scheduler × 1]
```

- The **api** answers users. It must be fast and can run as several instances.
- The **worker** handles background work such as sending email.
- The **scheduler** runs timed jobs, and there must be only **one** of it. Two would send every reminder twice.

With this split, a worker that eats memory does not take the API down, and each part can be restarted on its own.

```js
module.exports = {
  apps: [
    {
      name: 'api',
      script: 'dist/api.js',
      exec_mode: 'cluster',
      instances: 2,
      wait_ready: true, // waits for process.send('ready')
      listen_timeout: 10000,
      kill_timeout: 15000, // time allowed for a graceful stop
      max_memory_restart: '500M',
    },
    { name: 'worker', script: 'dist/worker.js', instances: 1, kill_timeout: 30000 },
    { name: 'scheduler', script: 'dist/scheduler.js', instances: 1 },
  ],
};
```

**`pm2 reload` only avoids downtime in cluster mode.** PM2 replaces instances one at a time, so another one is always there to take requests. In fork mode, or with a single instance, there is still a gap during the restart.

Running several instances also means no state may live in process memory. Sessions and rate-limit counters belong in Redis or the database.

## 3. Graceful shutdown

When told to stop, a process should follow this order: stop taking new work, finish what is in progress, close connections, then exit.

```js
function setupShutdown({ server, stopJobs, closeConnections, timeoutMs, exit = process.exit }) {
  let started = false;

  const shutdown = async () => {
    if (started) return;
    started = true;
    const timer = setTimeout(() => exit(1), timeoutMs); // don't wait forever

    try {
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeIdleConnections();
      });
      await stopJobs();
      await closeConnections(); // the database closes last
      clearTimeout(timer);
      exit(0);
    } catch {
      exit(1);
    }
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return shutdown;
}
```

PM2 sends `SIGINT`, while systemd and Docker send `SIGTERM`, so handle both. `timeoutMs` must be shorter than `kill_timeout`, or PM2 will cut the process off first.

A graceful stop only lowers the risk. The server can still lose power, so background jobs must be safe to run again.

## 4. Health checks that answer the right question

An endpoint that always returns `OK` only proves the process is alive. I split it in two:

```js
app.get('/health/live', (req, res) => res.status(200).json({ status: 'alive' }));

app.get('/health/ready', async (req, res) => {
  try {
    await withTimeout(Promise.all([db.command({ ping: 1 }), redis.ping()]), 1000);
    res.status(200).json({ status: 'ready' });
  } catch {
    res.status(503).json({ status: 'not_ready' });
  }
});
```

- **live** fails: restart the process.
- **ready** fails: stop sending requests and raise an alert.

Don't restart when `ready` fails. If the database is slow, restarting the API over and over only makes things worse.

Neither endpoint notices a worker that has stopped working. For background work, the metric to trust is **the age of the oldest waiting job**.

## 5. Nginx in front

Nginx handles TLS, static files, compression and request size limits. Two details often cause bugs that are hard to find:

**The real IP address.** Node.js only sees Nginx's IP; the user's is in `X-Forwarded-For`. In Express, declare the actual number of proxies, such as `app.set('trust proxy', 1)`. Setting it to `true` trusts whatever the client sends, which defeats per-IP limits.

**WebSocket.** The `Upgrade` header must be forwarded and the read timeout raised, or quiet connections will be dropped.

## 6. Migrations without downtime

When instances are reloaded one by one, the old and new versions **run at the same time** for a few seconds. Renaming a field in one step breaks one of them.

I split the change into expand and contract steps:

1. Deploy code that writes both the old and new fields but still reads the old one.
2. Fill in the new field for existing data.
3. Deploy code that reads the new field.
4. Once stable, remove the old field.

Step 2 should run in small batches and be safe to repeat:

```js
async function backfill(patients, batchSize) {
  const missing = { fullName: { $exists: false } };

  for (;;) {
    const docs = await patients.find(missing).limit(batchSize).toArray();
    if (docs.length === 0) return;

    await patients.bulkWrite(
      docs.map((doc) => ({
        updateOne: {
          filter: { _id: doc._id, ...missing }, // never overwrites newer data
          update: { $set: { fullName: `${doc.lastName} ${doc.firstName}` } },
        },
      }))
    );
  }
}
```

After each step you can return to the previous version of the code without losing data. That is the main point of splitting it up.

## 7. A backup you haven't restored is not a backup

Two numbers to agree on with the business:

- **RPO:** how much data can we afford to lose? A nightly backup means up to about 24 hours.
- **RTO:** how long may recovery take?

For MongoDB, I use `mongodump` rather than `mongoexport`. `mongoexport` produces JSON for exchanging data: it does not include indexes and can lose type information.

A checklist:

- File names contain the date and time, so today's backup does not overwrite yesterday's.
- A copy lives on **another machine**, encrypted.
- Retention is tiered, for example 7 daily, 4 weekly and 6 monthly backups.
- An alert fires when there is **no** new backup, not only when the script fails.
- Once a month, restore to a separate machine and record how long it takes.

Data corrupted on Monday may not be noticed until Friday, so a single copy is not enough.

## 8. Alert on what users feel

CPU at 90% is not necessarily an incident. Failed bookings are. My first four alerts are:

1. An external check: the home page or `ready` does not respond.
2. The rate of 5xx errors rises.
3. The oldest background job has waited too long.
4. The disk is nearly full, or the TLS certificate is about to expire.

Monitoring must live **outside** the server it watches.

Logs should be structured and carry a request ID. Don't forget log rotation: a disk filled up by logs is a sad way to go down.

Targets should be realistic too. 99.9% per month allows only about **43 minutes** of downtime, which is hard to achieve with one server and nobody on night duty.

## 9. During an incident

1. **Confirm the scope:** who is affected, and since when?
2. **What just changed?** If you have just deployed, roll back.
3. **Restore first, find the cause later.** But save logs and metrics before restarting anything.
4. **Follow the request's path:** DNS, Nginx, API, Redis, database.
5. **Write down the timeline** and keep people informed.

Afterwards, write a short review: what happened, why it was not noticed sooner, and what will prevent it next time. The aim is to fix the system, not to find someone to blame.

## 10. Pros and cons

**Pros:** low cost, easy to understand, and one person can know all of it.

**Cons:** one server is a single point of failure. Graceful reloads do nothing for you when the hardware dies.

Sensible next steps: move the database to a managed service or a replica set, add a second API server behind a load balancer, and only then think about container orchestration.

## Summary

1. Separate the API, worker and scheduler.
2. Shut down gracefully and reload in cluster mode.
3. Tell alive apart from ready.
4. Migrate by expanding, then contracting.
5. Practise restoring backups.
6. In an incident, restore service first.
