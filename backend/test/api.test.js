import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createApp } from '../src/app.js'

let server
let baseUrl
let tmpDir

async function req(urlPath, { method = 'GET', token, body } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  const json = text ? JSON.parse(text) : null
  return { status: res.status, json, res }
}

describe('MyTurn Backend API', () => {
  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myturn-test-'))
    const app = createApp({
      dataDir: path.join(tmpDir, 'data'),
      dbPath: ':memory:',
      uploadsDir: path.join(tmpDir, 'uploads'),
      jwtSecret: 'test-secret-key-at-least-32-chars-long',
    })
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const { port } = server.address()
        baseUrl = `http://127.0.0.1:${port}`
        resolve()
      })
    })
  })

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve))
    }
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('health check returns ok', async () => {
    const { status, json } = await req('/api/health')
    assert.equal(status, 200)
    assert.equal(json.ok, true)
  })

  it('rejects unauthenticated requests to protected endpoints', async () => {
    const { status } = await req('/api/state')
    assert.equal(status, 401)
  })

  it('handles full multi-user lifecycle: auth, groups, invites, expenses, receipts, settles, profile', async () => {
    // 1. Signup Alice (gets seeded Goa Trip 2026 demo group)
    const aliceSignup = await req('/api/auth/signup', {
      method: 'POST',
      body: { name: 'Alice', email: 'alice@example.com', password: 'secret123' },
    })
    assert.equal(aliceSignup.status, 201)
    assert.ok(aliceSignup.json.token)
    assert.equal(aliceSignup.json.user.name, 'Alice')
    assert.equal(aliceSignup.json.groups.length, 1)
    assert.equal(aliceSignup.json.groups[0].name, 'Goa Trip 2026')
    const aliceToken = aliceSignup.json.token

    // 2. Signup Rahul (seeded member name should NOT inherit Alice's demo group!)
    const rahulSignup = await req('/api/auth/signup', {
      method: 'POST',
      body: { name: 'Rahul', email: 'rahul@example.com', password: 'password1' },
    })
    assert.equal(rahulSignup.status, 201)
    assert.equal(rahulSignup.json.groups.length, 1)
    assert.ok(rahulSignup.json.groups[0].members.includes('Rahul'))
    assert.ok(!rahulSignup.json.groups[0].members.includes('Alice'))
    const rahulToken = rahulSignup.json.token

    // 3. Duplicate email or name rejected
    const dupEmail = await req('/api/auth/signup', {
      method: 'POST',
      body: { name: 'Alice2', email: 'ALICE@example.com', password: 'secret123' },
    })
    assert.equal(dupEmail.status, 409)

    // 4. Alice creates a real shared group
    const createGroup = await req('/api/groups', {
      method: 'POST',
      token: aliceToken,
      body: {
        name: 'Manali Ride',
        type: 'Trip',
        cur: '₹',
        icon: '🚌',
        members: ['Charlie'],
      },
    })
    assert.equal(createGroup.status, 201)
    const groupId = createGroup.json.group.id
    assert.deepEqual(createGroup.json.group.members, ['Alice', 'Charlie'])

    // 5. Public invite preview works without auth
    const preview = await req(`/api/groups/${groupId}/invite`)
    assert.equal(preview.status, 200)
    assert.equal(preview.json.group.name, 'Manali Ride')

    // 6. Rahul joins via invite link
    const joinRes = await req(`/api/groups/${groupId}/join`, {
      method: 'POST',
      token: rahulToken,
    })
    assert.equal(joinRes.status, 200)
    const manaliForRahul = joinRes.json.groups.find((g) => g.id === groupId)
    assert.ok(manaliForRahul.members.includes('Rahul'))

    // 7. Alice adds a member manually
    const addMem = await req(`/api/groups/${groupId}/members`, {
      method: 'POST',
      token: aliceToken,
      body: { name: 'Meera' },
    })
    assert.equal(addMem.status, 201)
    assert.equal(addMem.json.groups.find((g) => g.id === groupId).members.length, 4)

    // 8. Alice adds an expense with a valid 1x1 PNG receipt
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    const addExp = await req(`/api/groups/${groupId}/expenses`, {
      method: 'POST',
      token: aliceToken,
      body: {
        title: 'Cabin',
        amt: 30000,
        payer: 'Alice',
        split: { Alice: 10000, Rahul: 10000, Charlie: 10000 },
        date: '2026-12-05',
        cat: 'Stay',
        receipt: tinyPng,
      },
    })
    assert.equal(addExp.status, 201)
    const exp = addExp.json.groups.find((g) => g.id === groupId).expenses[0]
    assert.equal(exp.title, 'Cabin')
    assert.ok(exp.receipt.startsWith('/uploads/'))

    // Verify receipt file is actually served over HTTP
    const receiptFetch = await fetch(`${baseUrl}${exp.receipt}`)
    assert.equal(receiptFetch.status, 200)

    // 9. Rahul records a payment to Alice
    const recSettle = await req(`/api/groups/${groupId}/settles`, {
      method: 'POST',
      token: rahulToken,
      body: { from: 'Rahul', to: 'Alice', amt: 10000, date: '2026-12-05' },
    })
    assert.equal(recSettle.status, 201)
    const settle = recSettle.json.groups.find((g) => g.id === groupId).settles[0]
    assert.equal(settle.status, 'pending')

    // Only receiver (Alice) can confirm; Rahul confirming must return 403
    const badConfirm = await req(`/api/groups/${groupId}/settles/${settle.id}/confirm`, {
      method: 'PATCH',
      token: rahulToken,
    })
    assert.equal(badConfirm.status, 403)

    const goodConfirm = await req(`/api/groups/${groupId}/settles/${settle.id}/confirm`, {
      method: 'PATCH',
      token: aliceToken,
    })
    assert.equal(goodConfirm.status, 200)
    assert.equal(goodConfirm.json.groups.find((g) => g.id === groupId).settles[0].status, 'confirmed')

    // 10. Notifications exist for Rahul and mark-all-read works
    const rahulStateBefore = await req('/api/state', { token: rahulToken })
    assert.ok(rahulStateBefore.json.notes.some((n) => !n.read))
    const readAll = await req('/api/notifications/read-all', { method: 'POST', token: rahulToken })
    assert.equal(readAll.status, 200)
    assert.ok(readAll.json.notes.every((n) => n.read))

    // 11. Alice renames profile -> updates expense payer & settles across DB
    const renameProfile = await req('/api/account/profile', {
      method: 'PATCH',
      token: aliceToken,
      body: { name: 'Alice S', email: 'alice@example.com', cur: '₹', lang: 'English', notify: true },
    })
    assert.equal(renameProfile.status, 200)
    const updatedGroup = renameProfile.json.groups.find((g) => g.id === groupId)
    assert.ok(updatedGroup.members.includes('Alice S'))
    assert.equal(updatedGroup.expenses[0].payer, 'Alice S')
    assert.equal(updatedGroup.expenses[0].split['Alice S'], 10000)
    assert.equal(updatedGroup.settles[0].to, 'Alice S')

    // 12. Change password and login with new password
    const chPw = await req('/api/account/password', {
      method: 'PATCH',
      token: aliceToken,
      body: { currentPassword: 'secret123', newPassword: 'newsecret456' },
    })
    assert.equal(chPw.status, 200)

    const loginNew = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'newsecret456' },
    })
    assert.equal(loginNew.status, 200)

    // 13. Forgot password flow
    const forgot = await req('/api/auth/forgot', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'resetpassword789' },
    })
    assert.equal(forgot.status, 200)

    const loginReset = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'resetpassword789' },
    })
    assert.equal(loginReset.status, 200)

    // 14. Delete expense & delete group
    const delExp = await req(`/api/groups/${groupId}/expenses/${exp.id}`, {
      method: 'DELETE',
      token: aliceToken,
    })
    assert.equal(delExp.status, 200)
    assert.equal(delExp.json.groups.find((g) => g.id === groupId).expenses.length, 0)

    const delGroup = await req(`/api/groups/${groupId}`, {
      method: 'DELETE',
      token: aliceToken,
    })
    assert.equal(delGroup.status, 200)
    assert.ok(!delGroup.json.groups.some((g) => g.id === groupId))

    // 15. Delete account
    const delAcc = await req('/api/account', { method: 'DELETE', token: aliceToken })
    assert.equal(delAcc.status, 200)
    const afterDel = await req('/api/state', { token: aliceToken })
    assert.equal(afterDel.status, 401)
  })

  it('supports serverless mode with inline receipts and DB-backed jwt_secret', async () => {
    const app2 = createApp({ dbPath: ':memory:', serverless: true })
    let s2
    await new Promise((resolve) => {
      s2 = app2.listen(0, resolve)
    })
    try {
      const { port } = s2.address()
      const url2 = `http://127.0.0.1:${port}`
      const tinyPng =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

      const signupRes = await fetch(`${url2}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Sam', email: 'sam@example.com', password: 'password123' }),
      })
      assert.equal(signupRes.status, 201)
      const signupJson = await signupRes.json()
      const groupId = signupJson.groups[0].id

      const expRes = await fetch(`${url2}/api/groups/${groupId}/expenses`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupJson.token}`,
        },
        body: JSON.stringify({
          title: 'Taxi',
          amt: 50000,
          payer: 'Sam',
          split: { Sam: 25000, Rahul: 25000 },
          date: '2026-12-05',
          cat: 'Travel',
          receipt: tinyPng,
        }),
      })
      assert.equal(expRes.status, 201)
      const expJson = await expRes.json()
      const taxi = expJson.groups[0].expenses.find((e) => e.title === 'Taxi')
      assert.equal(taxi.receipt, tinyPng)
    } finally {
      await new Promise((resolve) => s2.close(resolve))
      await app2.locals.db.close()
    }
  })
})
