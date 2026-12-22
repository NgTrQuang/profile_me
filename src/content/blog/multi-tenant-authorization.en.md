---
title: "Authorization in multi-tenant systems: being logged in doesn't mean you may see it"
date: "2026-12-22"
description: "Three layers of access checks, tenant-scoped queries, a central policy and a test matrix that keep customers' data apart."
tags: ["Node.js", "Security", "Authorization", "Multi-tenant", "System Design"]
---

> This post presents a reference design. The product, roles and code are hypothetical examples and do not describe any company's or client's system.

## 1. The problem

A project management app serves many companies from the same database. Each company has its own workspace.

Lan is properly logged in and opens her project at `/projects/42`. If she changes the address to `/projects/43`, which belongs to another company, what happens?

The bug in this situation is called **Broken Object Level Authorization**, and it is first on the OWASP API Security Top 10 for 2023. It is common because the code works in every ordinary test: developers rarely try it with an account from another company.

## 2. Three different questions

| Layer | Question | Example |
|---|---|---|
| Authentication | Who are you? | The session is still valid |
| Role | May you do this kind of thing? | Members cannot delete projects |
| Data scope | May you do it **to this record**? | The project must belong to your workspace |

Middleware such as `requireRole('manager')` only answers the first two. A manager at company A is still a manager while looking at company B's data.

## 3. The server decides the scope

A `workspaceId` in the body, query or URL is only **what the client asks for**, not proof of access. The server determines the scope from the session and the membership stored in the database:

```js
async function loadActor(req, res, next) {
  const membership = await memberships.findOne({
    userId: req.session.userId,
    workspaceId: req.session.workspaceId,
    status: 'active',
  });
  if (!membership) return res.status(401).json({ error: 'unauthenticated' });

  const { userId, workspaceId, role } = membership;
  req.actor = { userId, workspaceId, role };
  next();
}
```

Reading the membership on every request costs one extra query. In return, revoking someone's access takes effect immediately.

Putting the role in a JWT saves that query, but the old permissions last until the token expires. A middle ground is short-lived tokens, or a cache of a few seconds that is cleared when permissions change.

## 4. Put the scope into the query

The error-prone way is to load the data first, check it afterwards, and remember to do so in every endpoint. I want forgetting to be harder than doing it right:

```js
function projectsFor(actor) {
  const scope = { workspaceId: actor.workspaceId };

  return {
    findById: (id) => projects.findOne({ $and: [{ _id: id }, scope] }),
    list: (filter = {}) => projects.find({ $and: [filter, scope] }),
    updateById: (id, changes) =>
      projects.updateOne({ $and: [{ _id: id }, scope] }, { $set: changes }),
  };
}
```

Controllers never use the collection directly, only `projectsFor(req.actor)`. The scope is always added, and `$and` ensures that a filter cannot override it.

Two things to remember:

- Build `filter` and `changes` from a list of allowed fields. Never pass `req.query` or `req.body` straight through, or a client could inject query operators or change `workspaceId` itself.
- Indexes should start with `workspaceId`, because every query filters on it.

## 5. One place for the policy

What remains is permission per action. If every controller has its own `if (role === ...)`, nobody can answer "who can delete a project?" without reading the entire codebase.

```js
const isManager = (actor) => ['owner', 'manager'].includes(actor.role);

const POLICY = {
  'project:read': () => true,
  'project:update': (actor, project) => isManager(actor) || project.leadId === actor.userId,
  'project:delete': (actor) => actor.role === 'owner',
};

function can(actor, action, resource) {
  if (resource.workspaceId !== actor.workspaceId) return false;
  const rule = POLICY[action];
  return rule ? rule(actor, resource) : false; // no rule means no access
}
```

`can` checks the workspace again even though the query is already scoped. It is a second line of defence for the day someone accidentally loads data another way.

The controller is then quite short:

```js
app.patch('/projects/:id', loadActor, async (req, res) => {
  const repo = projectsFor(req.actor);
  const project = await repo.findById(req.params.id);
  if (!project) return res.status(404).json({ error: 'not_found' });

  if (!can(req.actor, 'project:update', project)) {
    return res.status(403).json({ error: 'forbidden' });
  }

  const changes = parseProjectChanges(req.body); // accepts only name, dueDate
  if (!changes) return res.status(400).json({ error: 'invalid_changes' });

  await repo.updateById(project._id, changes);
  return res.json({ status: 'updated' });
});
```

Another company's project returns `404`, exactly like a project that does not exist. Returning `403` would accidentally confirm that the ID is real. `403` is only for people who may see the record but not perform that action.

## 6. Paths that are easy to forget

Basic read and update endpoints usually get checked carefully. These are easier to miss:

- **Exports and reports**, because they use their own queries.
- **Bulk operations**, when the list mixes in IDs from another tenant.
- **Lookups by a secondary key**, such as a serial or order number.
- **Actions with outside effects**, such as sending email or controlling a device.
- **WebSockets**, when access is only checked at connection time.
- **Background jobs**, which have no logged-in user and need an explicit scope.
- **Links to other records**, such as assigning a person from another company.

Hiding a button improves the experience, but it is not authorization. Every check must happen on the server.

## 7. Test with a matrix

Authorization suits automated testing well, because it can be written as a table:

| Caller | Read | Update | Delete |
|---|---|---|---|
| Owner, same workspace | 200 | 200 | 200 |
| Member, same workspace | 200 | 403 | 403 |
| Project lead | 200 | 200 | 403 |
| Owner of another workspace | 404 | 404 | 404 |
| Not logged in | 401 | 401 | 401 |

The fourth row matters most. I want every new endpoint to have a test using the account with **the highest role in a different tenant**.

## 8. Choosing the level of isolation

| Model | Pros | Cons |
|---|---|---|
| Shared tables with a `workspaceId` | Cheap, easy to run | One forgotten filter leaks data |
| One schema per tenant | Better isolation | Hard to migrate with many tenants |
| One database per tenant | Strong isolation, separate backups | Higher cost and operational effort |

In PostgreSQL, Row-Level Security lets the database apply the filter itself, which is a very worthwhile safeguard for the first model. In MongoDB, the main responsibility lies with the application's data access layer.

## 9. Pros and cons

**Pros:** checks are hard to forget, the policy lives in one place, and testing is easy.

**Cons:** another layer of abstraction and an extra query per request. System administrators who need to see several tenants must have a separate, audited path.

When the rules get more complex, such as per-document sharing or nested groups, consider a dedicated authorization tool.

## Summary

1. Role and data scope are two different checks.
2. The scope comes from the server, not the client.
3. Put the scope into the query so it is hard to forget.
4. No rule means no access.
5. Always test with an account from another tenant.
