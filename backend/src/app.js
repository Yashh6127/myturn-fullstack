import cors from 'cors'
import express from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { hashPassword, resolveJwtSecret, signToken, verifyPassword, verifyToken } from './auth.js'
import { createDatabase, withTransaction } from './db.js'
import {
  AppError,
  addNotificationForGroup,
  assertGroupMember,
  deleteReceiptFile,
  getUserById,
  getUserState,
  hydrateGroup,
  renameUserReferences,
  saveReceiptIfDataUrl,
  seedDemoGroup,
  serializeUser,
  validateExpensePayload,
} from './service.js'
import { CURRENCIES, GROUP_TYPES, LANGUAGES, fmt, isValidEmail, nowIso, today } from './utils.js'

export function createApp(options = {}) {
  const dataDir = options.dataDir || path.resolve(process.cwd(), 'data')
  const dbPath = options.dbPath || path.join(dataDir, 'myturn.db')
  const uploadsDir = options.uploadsDir || path.resolve(process.cwd(), 'uploads')
  const jwtSecret = options.jwtSecret || resolveJwtSecret(dataDir)
  const staticDir = options.staticDir || null

  const db = createDatabase(dbPath)
  fs.mkdirSync(uploadsDir, { recursive: true })

  const app = express()
  app.use(cors({ origin: true, credentials: true }))
  app.use(express.json({ limit: '2mb' }))
  app.use('/uploads', express.static(uploadsDir))

  function requireAuth(req, res, next) {
    const authHeader = req.headers.authorization || ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' })
    }
    const payload = verifyToken(token, jwtSecret)
    if (!payload || !payload.sub) {
      return res.status(401).json({ error: 'Invalid or expired session. Please log in again.' })
    }
    const user = getUserById(db, payload.sub)
    if (!user) {
      return res.status(401).json({ error: 'Account no longer exists.' })
    }
    req.user = user
    next()
  }

  // Health
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, status: 'healthy', timestamp: nowIso() })
  })

  // Auth routes
  app.post('/api/auth/signup', (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : ''
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : ''
    const password = typeof req.body.password === 'string' ? req.body.password : ''

    if (!isValidEmail(email)) {
      throw new AppError(400, 'Enter a valid email address.')
    }
    if (password.length < 6) {
      throw new AppError(400, 'Password must be at least 6 characters.')
    }
    if (!name) {
      throw new AppError(400, 'Enter your name.')
    }

    const existingEmail = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(email)
    if (existingEmail) {
      throw new AppError(409, 'That email already has an account. Log in instead.')
    }

    const existingName = db.prepare('SELECT id FROM users WHERE LOWER(name) = LOWER(?)').get(name)
    if (existingName) {
      throw new AppError(409, 'That name is taken. Add your surname.')
    }

    const skipSeed = Boolean(req.body.skipSeed)
    const userRow = withTransaction(db, () => {
      const passwordHash = hashPassword(password)
      const createdAt = nowIso()
      const info = db
        .prepare(
          'INSERT INTO users (name, email, password_hash, cur, lang, notify, cur_group_id, created_at) VALUES (?, ?, ?, ?, ?, 1, NULL, ?)'
        )
        .run(name, email, passwordHash, '₹', 'English', createdAt)

      const created = getUserById(db, Number(info.lastInsertRowid))
      if (!skipSeed) {
        seedDemoGroup(db, created)
      }
      return getUserById(db, created.id)
    })

    const token = signToken({ sub: userRow.id }, jwtSecret)
    res.status(201).json({ token, ...getUserState(db, userRow) })
  })

  app.post('/api/auth/login', (req, res) => {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : ''
    const password = typeof req.body.password === 'string' ? req.body.password : ''

    if (!isValidEmail(email)) {
      throw new AppError(400, 'Enter a valid email address.')
    }
    if (password.length < 6) {
      throw new AppError(400, 'Password must be at least 6 characters.')
    }

    const userRow = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(email)
    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      throw new AppError(401, 'Email or password is wrong.')
    }

    const token = signToken({ sub: userRow.id }, jwtSecret)
    res.json({ token, ...getUserState(db, userRow) })
  })

  app.post('/api/auth/forgot', (req, res) => {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : ''
    const password = typeof req.body.password === 'string' ? req.body.password : ''

    if (!isValidEmail(email)) {
      throw new AppError(400, 'Enter a valid email address.')
    }
    const userRow = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(email)
    if (!userRow) {
      throw new AppError(404, 'No account found with that email.')
    }
    if (password.length < 6) {
      throw new AppError(400, 'Choose a new password of at least 6 characters.')
    }

    const newHash = hashPassword(password)
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, userRow.id)
    res.json({ ok: true, message: 'Password changed. You can log in now.' })
  })

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: serializeUser(req.user) })
  })

  // Full state bootstrap
  app.get('/api/state', requireAuth, (req, res) => {
    res.json(getUserState(db, req.user))
  })

  // Account routes
  app.put('/api/account/current-group', requireAuth, (req, res) => {
    const groupId = req.body.groupId === null || req.body.groupId === undefined ? null : Number(req.body.groupId)
    if (groupId !== null) {
      assertGroupMember(db, groupId, req.user)
    }
    db.prepare('UPDATE users SET cur_group_id = ? WHERE id = ?').run(groupId, req.user.id)
    res.json({ cur: groupId })
  })

  app.patch('/api/account/profile', requireAuth, (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : ''
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : ''
    const cur = CURRENCIES.includes(req.body.cur) ? req.body.cur : req.user.cur
    const lang = LANGUAGES.includes(req.body.lang) ? req.body.lang : req.user.lang
    const notify = req.body.notify === undefined ? Boolean(req.user.notify) : Boolean(req.body.notify)

    if (!name) throw new AppError(400, 'Name cannot be empty.')
    if (!isValidEmail(email)) throw new AppError(400, 'Enter a valid email.')

    const emailTaken = db
      .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?')
      .get(email, req.user.id)
    if (emailTaken) throw new AppError(409, 'That email is already used.')

    const nameTaken = db
      .prepare('SELECT id FROM users WHERE LOWER(name) = LOWER(?) AND id != ?')
      .get(name, req.user.id)
    if (nameTaken) throw new AppError(409, 'That name is already used.')

    withTransaction(db, () => {
      if (name !== req.user.name) {
        renameUserReferences(db, req.user.name, name)
      }
      db.prepare('UPDATE users SET name = ?, email = ?, cur = ?, lang = ?, notify = ? WHERE id = ?').run(
        name,
        email,
        cur,
        lang,
        notify ? 1 : 0,
        req.user.id
      )
    })

    const updatedUser = getUserById(db, req.user.id)
    res.json(getUserState(db, updatedUser))
  })

  app.patch('/api/account/password', requireAuth, (req, res) => {
    const currentPassword = typeof req.body.currentPassword === 'string' ? req.body.currentPassword : ''
    const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : ''

    if (!verifyPassword(currentPassword, req.user.password_hash)) {
      throw new AppError(400, 'Current password is wrong.')
    }
    if (newPassword.length < 6) {
      throw new AppError(400, 'New password must be at least 6 characters.')
    }

    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), req.user.id)
    res.json({ ok: true, message: 'Password changed.' })
  })

  app.delete('/api/account', requireAuth, (req, res) => {
    db.prepare('DELETE FROM users WHERE id = ?').run(req.user.id)
    res.json({ ok: true })
  })

  // Groups
  app.get('/api/groups', requireAuth, (req, res) => {
    const { groups } = getUserState(db, req.user)
    res.json({ groups })
  })

  app.post('/api/groups', requireAuth, (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : ''
    const type = GROUP_TYPES.includes(req.body.type) ? req.body.type : 'Trip'
    const cur = CURRENCIES.includes(req.body.cur) ? req.body.cur : '₹'
    const icon = typeof req.body.icon === 'string' && req.body.icon.trim() ? req.body.icon.trim() : '🏖️'
    const rawMembers = Array.isArray(req.body.members) ? req.body.members : []

    const cleaned = []
    const seen = new Set()
    const pushMember = (m) => {
      const trimmed = typeof m === 'string' ? m.trim() : ''
      if (!trimmed) return
      const key = trimmed.toLowerCase()
      if (!seen.has(key)) {
        seen.add(key)
        cleaned.push(trimmed)
      }
    }

    pushMember(req.user.name)
    rawMembers.forEach(pushMember)

    if (!name) throw new AppError(400, 'Give the group a name.')
    if (cleaned.length < 2) throw new AppError(400, 'Add at least one friend.')

    const groupId = withTransaction(db, () => {
      const createdAt = nowIso()
      const info = db
        .prepare(
          'INSERT INTO groups (name, type, cur, icon, owner_user_id, is_demo, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
        )
        .run(name, type, cur, icon, req.user.id, createdAt)

      const id = Number(info.lastInsertRowid)
      const insertMem = db.prepare('INSERT INTO group_members (group_id, name, position) VALUES (?, ?, ?)')
      cleaned.forEach((m, idx) => insertMem.run(id, m, idx))

      db.prepare('UPDATE users SET cur_group_id = ? WHERE id = ?').run(id, req.user.id)
      addNotificationForGroup(db, id, `${req.user.name} created the group ${name}`)
      return id
    })

    const updatedUser = getUserById(db, req.user.id)
    const groupRow = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId)
    res.status(201).json({ group: hydrateGroup(db, groupRow), ...getUserState(db, updatedUser) })
  })

  app.get('/api/groups/:id', requireAuth, (req, res) => {
    const groupId = Number(req.params.id)
    const { groupRow } = assertGroupMember(db, groupId, req.user)
    res.json({ group: hydrateGroup(db, groupRow) })
  })

  // Public invite preview for /join/:id
  app.get('/api/groups/:id/invite', (req, res) => {
    const groupId = Number(req.params.id)
    const groupRow = db.prepare('SELECT id, name, type, cur, icon FROM groups WHERE id = ?').get(groupId)
    if (!groupRow) {
      throw new AppError(404, 'Invite link is invalid or the group no longer exists.')
    }
    const members = db
      .prepare('SELECT name FROM group_members WHERE group_id = ? ORDER BY position ASC, id ASC')
      .all(groupId)
      .map((r) => r.name)

    res.json({
      group: {
        id: groupRow.id,
        name: groupRow.name,
        type: groupRow.type,
        cur: groupRow.cur,
        icon: groupRow.icon,
        members,
      },
    })
  })

  app.post('/api/groups/:id/join', requireAuth, (req, res) => {
    const groupId = Number(req.params.id)
    const groupRow = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId)
    if (!groupRow) {
      throw new AppError(404, 'Invite link is invalid or the group no longer exists.')
    }

    withTransaction(db, () => {
      if (groupRow.is_demo && groupRow.owner_user_id !== req.user.id) {
        db.prepare('UPDATE groups SET is_demo = 0 WHERE id = ?').run(groupId)
      }
      const existing = db
        .prepare('SELECT id FROM group_members WHERE group_id = ? AND LOWER(name) = LOWER(?)')
        .get(groupId, req.user.name)

      if (!existing) {
        const posRow = db
          .prepare('SELECT COALESCE(MAX(position), -1) AS maxPos FROM group_members WHERE group_id = ?')
          .get(groupId)
        db.prepare('INSERT INTO group_members (group_id, name, position) VALUES (?, ?, ?)').run(
          groupId,
          req.user.name,
          posRow.maxPos + 1
        )
        addNotificationForGroup(db, groupId, `${req.user.name} joined ${groupRow.name}`)
      }

      db.prepare('UPDATE users SET cur_group_id = ? WHERE id = ?').run(groupId, req.user.id)
    })

    const updatedUser = getUserById(db, req.user.id)
    res.json(getUserState(db, updatedUser))
  })

  app.patch('/api/groups/:id', requireAuth, (req, res) => {
    const groupId = Number(req.params.id)
    assertGroupMember(db, groupId, req.user)

    const name = typeof req.body.name === 'string' ? req.body.name.trim() : ''
    if (!name) throw new AppError(400, 'Group name cannot be empty.')

    db.prepare('UPDATE groups SET name = ? WHERE id = ?').run(name, groupId)
    res.json(getUserState(db, req.user))
  })

  app.delete('/api/groups/:id', requireAuth, (req, res) => {
    const groupId = Number(req.params.id)
    assertGroupMember(db, groupId, req.user)

    const receipts = db
      .prepare('SELECT receipt FROM expenses WHERE group_id = ? AND receipt IS NOT NULL')
      .all(groupId)

    withTransaction(db, () => {
      db.prepare('DELETE FROM groups WHERE id = ?').run(groupId)
      if (req.user.cur_group_id === groupId) {
        db.prepare('UPDATE users SET cur_group_id = NULL WHERE id = ?').run(req.user.id)
      }
    })

    receipts.forEach((r) => deleteReceiptFile(r.receipt, uploadsDir))
    const updatedUser = getUserById(db, req.user.id)
    res.json(getUserState(db, updatedUser))
  })

  app.post('/api/groups/:id/members', requireAuth, (req, res) => {
    const groupId = Number(req.params.id)
    const { groupRow } = assertGroupMember(db, groupId, req.user)

    const memberName = typeof req.body.name === 'string' ? req.body.name.trim() : ''
    if (!memberName) throw new AppError(400, 'Enter a member name.')

    const exists = db
      .prepare('SELECT id FROM group_members WHERE group_id = ? AND LOWER(name) = LOWER(?)')
      .get(groupId, memberName)
    if (exists) throw new AppError(409, `${memberName} is already in this group.`)

    withTransaction(db, () => {
      const posRow = db
        .prepare('SELECT COALESCE(MAX(position), -1) AS maxPos FROM group_members WHERE group_id = ?')
        .get(groupId)
      db.prepare('INSERT INTO group_members (group_id, name, position) VALUES (?, ?, ?)').run(
        groupId,
        memberName,
        posRow.maxPos + 1
      )
      addNotificationForGroup(db, groupId, `${memberName} joined ${groupRow.name}`)
    })

    res.status(201).json(getUserState(db, req.user))
  })

  // Expenses
  app.post('/api/groups/:id/expenses', requireAuth, (req, res) => {
    const groupId = Number(req.params.id)
    const { groupRow } = assertGroupMember(db, groupId, req.user)
    const members = db
      .prepare('SELECT name FROM group_members WHERE group_id = ? ORDER BY position ASC, id ASC')
      .all(groupId)
      .map((r) => r.name)

    const { title, amt, payer, split, date, cat } = validateExpensePayload(req.body, members)
    const receiptPath = saveReceiptIfDataUrl(req.body.receipt, uploadsDir)

    withTransaction(db, () => {
      db.prepare(
        'INSERT INTO expenses (group_id, title, amt, payer, split_json, date, cat, by_name, receipt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(groupId, title, amt, payer, JSON.stringify(split), date, cat, req.user.name, receiptPath, nowIso())

      addNotificationForGroup(
        db,
        groupId,
        `${req.user.name} added ${title} (${fmt(amt, groupRow.cur)}) in ${groupRow.name}`
      )
    })

    res.status(201).json(getUserState(db, req.user))
  })

  app.delete('/api/groups/:id/expenses/:expenseId', requireAuth, (req, res) => {
    const groupId = Number(req.params.id)
    const expenseId = Number(req.params.expenseId)
    assertGroupMember(db, groupId, req.user)

    const exp = db.prepare('SELECT * FROM expenses WHERE id = ? AND group_id = ?').get(expenseId, groupId)
    if (!exp) throw new AppError(404, 'Expense not found.')

    withTransaction(db, () => {
      db.prepare('DELETE FROM expenses WHERE id = ?').run(expenseId)
      addNotificationForGroup(db, groupId, `${req.user.name} deleted ${exp.title}`)
    })

    deleteReceiptFile(exp.receipt, uploadsDir)
    res.json(getUserState(db, req.user))
  })

  // Settlements
  app.post('/api/groups/:id/settles', requireAuth, (req, res) => {
    const groupId = Number(req.params.id)
    const { groupRow } = assertGroupMember(db, groupId, req.user)
    const members = db
      .prepare('SELECT name FROM group_members WHERE group_id = ?')
      .all(groupId)
      .map((r) => r.name)

    const from = typeof req.body.from === 'string' ? req.body.from.trim() : ''
    const to = typeof req.body.to === 'string' ? req.body.to.trim() : ''
    const amt = Number(req.body.amt)

    if (!members.includes(from) || !members.includes(to)) {
      throw new AppError(400, 'Both people must belong to this group.')
    }
    if (from === to) {
      throw new AppError(400, 'Choose two different people.')
    }
    if (!Number.isInteger(amt) || amt <= 0) {
      throw new AppError(400, 'Enter the amount paid.')
    }

    const date = typeof req.body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date) ? req.body.date : today()

    withTransaction(db, () => {
      db.prepare(
        'INSERT INTO settles (group_id, from_member, to_member, amt, status, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(groupId, from, to, amt, 'pending', date, nowIso())

      addNotificationForGroup(db, groupId, `${from} recorded a payment of ${fmt(amt, groupRow.cur)} to ${to}`)
    })

    res.status(201).json(getUserState(db, req.user))
  })

  app.patch('/api/groups/:id/settles/:settleId/confirm', requireAuth, (req, res) => {
    const groupId = Number(req.params.id)
    const settleId = Number(req.params.settleId)
    const { groupRow } = assertGroupMember(db, groupId, req.user)

    const settle = db.prepare('SELECT * FROM settles WHERE id = ? AND group_id = ?').get(settleId, groupId)
    if (!settle) throw new AppError(404, 'Settlement record not found.')

    if (settle.to_member.toLowerCase() !== req.user.name.toLowerCase()) {
      throw new AppError(403, `Only ${settle.to_member} can confirm receiving this payment.`)
    }
    if (settle.status === 'confirmed') {
      return res.json(getUserState(db, req.user))
    }

    withTransaction(db, () => {
      db.prepare('UPDATE settles SET status = ? WHERE id = ?').run('confirmed', settleId)
      addNotificationForGroup(
        db,
        groupId,
        `${settle.to_member} confirmed ${fmt(settle.amt, groupRow.cur)} from ${settle.from_member}`
      )
    })

    res.json(getUserState(db, req.user))
  })

  // Notifications
  app.post('/api/notifications/read-all', requireAuth, (req, res) => {
    db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(req.user.id)
    res.json(getUserState(db, req.user))
  })

  // Optional static frontend serving in production
  if (staticDir && fs.existsSync(staticDir)) {
    app.use(express.static(staticDir))
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) return next()
      res.sendFile(path.join(staticDir, 'index.html'))
    })
  }

  // Error handling
  app.use((err, _req, res, _next) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: err.message })
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Uploaded payload is too large (max 2 MB).' })
    }
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({ error: 'Invalid JSON request body.' })
    }
    console.error(err)
    res.status(500).json({ error: 'Internal server error.' })
  })

  app.locals.db = db
  return app
}
