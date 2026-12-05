import crypto from 'node:crypto'
import cors from 'cors'
import express from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { hashPassword, resolveJwtSecret, signToken, verifyPassword, verifyToken } from './auth.js'
import { createDatabaseAdapter } from './db.js'
import {
  AppError,
  addNotificationForGroup,
  assertGroupMember,
  deleteReceiptFile,
  getUserById,
  getUserState,
  hydrateGroup,
  renameUserReferences,
  saveReceipt,
  seedDemoGroup,
  serializeUser,
  validateExpensePayload,
} from './service.js'
import { CURRENCIES, GROUP_TYPES, LANGUAGES, fmt, isValidEmail, nowIso, today } from './utils.js'

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

export function createApp(options = {}) {
  const isServerless = Boolean(process.env.VERCEL || options.serverless)
  const dataDir = options.dataDir || path.resolve(process.cwd(), 'data')
  const dbPath = options.dbPath || path.join(dataDir, 'myturn.db')
  const uploadsDir = options.uploadsDir || path.resolve(process.cwd(), 'uploads')
  const staticDir = options.staticDir || null

  const db = createDatabaseAdapter({
    connectionString: options.connectionString,
    dbPath,
  })
  const inlineReceipts = Boolean(isServerless || db.dialect === 'pg')

  if (!inlineReceipts) {
    fs.mkdirSync(uploadsDir, { recursive: true })
  }

  let resolvedSecret = options.jwtSecret || process.env.JWT_SECRET || ''
  let initPromise = null

  async function ensureInitialized() {
    if (!initPromise) {
      initPromise = (async () => {
        await db.init()
        if (!resolvedSecret) {
          if (db.dialect === 'pg' || isServerless) {
            const row = await db.get('SELECT value FROM app_meta WHERE key = ?', ['jwt_secret'])
            if (row?.value) {
              resolvedSecret = row.value
            } else {
              const generated = crypto.randomBytes(32).toString('hex')
              await db.run(
                'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING',
                ['jwt_secret', generated]
              )
              const persisted = await db.get('SELECT value FROM app_meta WHERE key = ?', ['jwt_secret'])
              resolvedSecret = persisted?.value || generated
            }
          } else {
            resolvedSecret = resolveJwtSecret(dataDir)
          }
        }
      })().catch((err) => {
        initPromise = null
        throw err
      })
    }
    return initPromise
  }

  const app = express()
  app.use(cors({ origin: true, credentials: true }))
  app.use(express.json({ limit: '2mb' }))
  if (!inlineReceipts) {
    app.use('/uploads', express.static(uploadsDir))
  }

  app.use(
    wrap(async (_req, _res, next) => {
      await ensureInitialized()
      next()
    })
  )

  const requireAuth = wrap(async (req, res, next) => {
    const authHeader = req.headers.authorization || ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' })
    }
    const payload = verifyToken(token, resolvedSecret)
    if (!payload || !payload.sub) {
      return res.status(401).json({ error: 'Invalid or expired session. Please log in again.' })
    }
    const user = await getUserById(db, payload.sub)
    if (!user) {
      return res.status(401).json({ error: 'Account no longer exists.' })
    }
    req.user = user
    next()
  })

  // Health
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, status: 'healthy', dialect: db.dialect, timestamp: nowIso() })
  })

  // Auth routes
  app.post(
    '/api/auth/signup',
    wrap(async (req, res) => {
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

      const existingEmail = await db.get('SELECT id FROM users WHERE LOWER(email) = LOWER(?)', [email])
      if (existingEmail) {
        throw new AppError(409, 'That email already has an account. Log in instead.')
      }

      const existingName = await db.get('SELECT id FROM users WHERE LOWER(name) = LOWER(?)', [name])
      if (existingName) {
        throw new AppError(409, 'That name is taken. Add your surname.')
      }

      const skipSeed = Boolean(req.body.skipSeed)
      const userRow = await db.transaction(async (tx) => {
        const passwordHash = hashPassword(password)
        const createdAt = nowIso()
        const newId = await tx.insert(
          'INSERT INTO users (name, email, password_hash, cur, lang, notify, cur_group_id, created_at) VALUES (?, ?, ?, ?, ?, 1, NULL, ?)',
          [name, email, passwordHash, '₹', 'English', createdAt]
        )

        const created = await getUserById(tx, newId)
        if (!skipSeed) {
          await seedDemoGroup(tx, created)
        }
        return getUserById(tx, created.id)
      })

      const token = signToken({ sub: Number(userRow.id) }, resolvedSecret)
      res.status(201).json({ token, ...(await getUserState(db, userRow)) })
    })
  )

  app.post(
    '/api/auth/login',
    wrap(async (req, res) => {
      const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : ''
      const password = typeof req.body.password === 'string' ? req.body.password : ''

      if (!isValidEmail(email)) {
        throw new AppError(400, 'Enter a valid email address.')
      }
      if (password.length < 6) {
        throw new AppError(400, 'Password must be at least 6 characters.')
      }

      const userRow = await db.get('SELECT * FROM users WHERE LOWER(email) = LOWER(?)', [email])
      if (!userRow || !verifyPassword(password, userRow.password_hash)) {
        throw new AppError(401, 'Email or password is wrong.')
      }

      const token = signToken({ sub: Number(userRow.id) }, resolvedSecret)
      res.json({ token, ...(await getUserState(db, userRow)) })
    })
  )

  app.post(
    '/api/auth/forgot',
    wrap(async (req, res) => {
      const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : ''
      const password = typeof req.body.password === 'string' ? req.body.password : ''

      if (!isValidEmail(email)) {
        throw new AppError(400, 'Enter a valid email address.')
      }
      const userRow = await db.get('SELECT * FROM users WHERE LOWER(email) = LOWER(?)', [email])
      if (!userRow) {
        throw new AppError(404, 'No account found with that email.')
      }
      if (password.length < 6) {
        throw new AppError(400, 'Choose a new password of at least 6 characters.')
      }

      const newHash = hashPassword(password)
      await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, Number(userRow.id)])
      res.json({ ok: true, message: 'Password changed. You can log in now.' })
    })
  )

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: serializeUser(req.user) })
  })

  // Full state bootstrap
  app.get(
    '/api/state',
    requireAuth,
    wrap(async (req, res) => {
      res.json(await getUserState(db, req.user))
    })
  )

  // Account routes
  app.put(
    '/api/account/current-group',
    requireAuth,
    wrap(async (req, res) => {
      const groupId =
        req.body.groupId === null || req.body.groupId === undefined ? null : Number(req.body.groupId)
      if (groupId !== null) {
        await assertGroupMember(db, groupId, req.user)
      }
      await db.run('UPDATE users SET cur_group_id = ? WHERE id = ?', [groupId, Number(req.user.id)])
      res.json({ cur: groupId })
    })
  )

  app.patch(
    '/api/account/profile',
    requireAuth,
    wrap(async (req, res) => {
      const name = typeof req.body.name === 'string' ? req.body.name.trim() : ''
      const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : ''
      const cur = CURRENCIES.includes(req.body.cur) ? req.body.cur : req.user.cur
      const lang = LANGUAGES.includes(req.body.lang) ? req.body.lang : req.user.lang
      const notify = req.body.notify === undefined ? Boolean(Number(req.user.notify)) : Boolean(req.body.notify)

      if (!name) throw new AppError(400, 'Name cannot be empty.')
      if (!isValidEmail(email)) throw new AppError(400, 'Enter a valid email.')

      const userId = Number(req.user.id)
      const emailTaken = await db.get('SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?', [
        email,
        userId,
      ])
      if (emailTaken) throw new AppError(409, 'That email is already used.')

      const nameTaken = await db.get('SELECT id FROM users WHERE LOWER(name) = LOWER(?) AND id != ?', [
        name,
        userId,
      ])
      if (nameTaken) throw new AppError(409, 'That name is already used.')

      await db.transaction(async (tx) => {
        if (name !== req.user.name) {
          await renameUserReferences(tx, req.user.name, name)
        }
        await tx.run('UPDATE users SET name = ?, email = ?, cur = ?, lang = ?, notify = ? WHERE id = ?', [
          name,
          email,
          cur,
          lang,
          notify ? 1 : 0,
          userId,
        ])
      })

      const updatedUser = await getUserById(db, userId)
      res.json(await getUserState(db, updatedUser))
    })
  )

  app.patch(
    '/api/account/password',
    requireAuth,
    wrap(async (req, res) => {
      const currentPassword = typeof req.body.currentPassword === 'string' ? req.body.currentPassword : ''
      const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : ''

      if (!verifyPassword(currentPassword, req.user.password_hash)) {
        throw new AppError(400, 'Current password is wrong.')
      }
      if (newPassword.length < 6) {
        throw new AppError(400, 'New password must be at least 6 characters.')
      }

      await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [
        hashPassword(newPassword),
        Number(req.user.id),
      ])
      res.json({ ok: true, message: 'Password changed.' })
    })
  )

  app.delete(
    '/api/account',
    requireAuth,
    wrap(async (req, res) => {
      await db.run('DELETE FROM users WHERE id = ?', [Number(req.user.id)])
      res.json({ ok: true })
    })
  )

  // Groups
  app.get(
    '/api/groups',
    requireAuth,
    wrap(async (req, res) => {
      const { groups } = await getUserState(db, req.user)
      res.json({ groups })
    })
  )

  app.post(
    '/api/groups',
    requireAuth,
    wrap(async (req, res) => {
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

      const userId = Number(req.user.id)
      const groupId = await db.transaction(async (tx) => {
        const createdAt = nowIso()
        const id = await tx.insert(
          'INSERT INTO groups (name, type, cur, icon, owner_user_id, is_demo, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
          [name, type, cur, icon, userId, createdAt]
        )

        for (let idx = 0; idx < cleaned.length; idx++) {
          await tx.run('INSERT INTO group_members (group_id, name, position) VALUES (?, ?, ?)', [
            id,
            cleaned[idx],
            idx,
          ])
        }

        await tx.run('UPDATE users SET cur_group_id = ? WHERE id = ?', [id, userId])
        await addNotificationForGroup(tx, id, `${req.user.name} created the group ${name}`)
        return id
      })

      const updatedUser = await getUserById(db, userId)
      const groupRow = await db.get('SELECT * FROM groups WHERE id = ?', [groupId])
      res.status(201).json({
        group: await hydrateGroup(db, groupRow),
        ...(await getUserState(db, updatedUser)),
      })
    })
  )

  app.get(
    '/api/groups/:id',
    requireAuth,
    wrap(async (req, res) => {
      const groupId = Number(req.params.id)
      const { groupRow } = await assertGroupMember(db, groupId, req.user)
      res.json({ group: await hydrateGroup(db, groupRow) })
    })
  )

  // Public invite preview for /join/:id
  app.get(
    '/api/groups/:id/invite',
    wrap(async (req, res) => {
      const groupId = Number(req.params.id)
      const groupRow = await db.get('SELECT id, name, type, cur, icon FROM groups WHERE id = ?', [groupId])
      if (!groupRow) {
        throw new AppError(404, 'Invite link is invalid or the group no longer exists.')
      }
      const memberRows = await db.all(
        'SELECT name FROM group_members WHERE group_id = ? ORDER BY position ASC, id ASC',
        [groupId]
      )
      const members = memberRows.map((r) => r.name)

      res.json({
        group: {
          id: Number(groupRow.id),
          name: groupRow.name,
          type: groupRow.type,
          cur: groupRow.cur,
          icon: groupRow.icon,
          members,
        },
      })
    })
  )

  app.post(
    '/api/groups/:id/join',
    requireAuth,
    wrap(async (req, res) => {
      const groupId = Number(req.params.id)
      const groupRow = await db.get('SELECT * FROM groups WHERE id = ?', [groupId])
      if (!groupRow) {
        throw new AppError(404, 'Invite link is invalid or the group no longer exists.')
      }

      const userId = Number(req.user.id)
      await db.transaction(async (tx) => {
        if (Number(groupRow.is_demo) === 1 && Number(groupRow.owner_user_id) !== userId) {
          await tx.run('UPDATE groups SET is_demo = 0 WHERE id = ?', [groupId])
        }
        const existing = await tx.get(
          'SELECT id FROM group_members WHERE group_id = ? AND LOWER(name) = LOWER(?)',
          [groupId, req.user.name]
        )

        if (!existing) {
          const posRow = await tx.get(
            'SELECT COALESCE(MAX(position), -1) AS max_pos FROM group_members WHERE group_id = ?',
            [groupId]
          )
          await tx.run('INSERT INTO group_members (group_id, name, position) VALUES (?, ?, ?)', [
            groupId,
            req.user.name,
            Number(posRow.max_pos) + 1,
          ])
          await addNotificationForGroup(tx, groupId, `${req.user.name} joined ${groupRow.name}`)
        }

        await tx.run('UPDATE users SET cur_group_id = ? WHERE id = ?', [groupId, userId])
      })

      const updatedUser = await getUserById(db, userId)
      res.json(await getUserState(db, updatedUser))
    })
  )

  app.patch(
    '/api/groups/:id',
    requireAuth,
    wrap(async (req, res) => {
      const groupId = Number(req.params.id)
      await assertGroupMember(db, groupId, req.user)

      const name = typeof req.body.name === 'string' ? req.body.name.trim() : ''
      if (!name) throw new AppError(400, 'Group name cannot be empty.')

      await db.run('UPDATE groups SET name = ? WHERE id = ?', [name, groupId])
      res.json(await getUserState(db, req.user))
    })
  )

  app.delete(
    '/api/groups/:id',
    requireAuth,
    wrap(async (req, res) => {
      const groupId = Number(req.params.id)
      await assertGroupMember(db, groupId, req.user)

      const receipts = await db.all(
        'SELECT receipt FROM expenses WHERE group_id = ? AND receipt IS NOT NULL',
        [groupId]
      )

      const userId = Number(req.user.id)
      await db.transaction(async (tx) => {
        await tx.run('DELETE FROM groups WHERE id = ?', [groupId])
        if (Number(req.user.cur_group_id) === groupId) {
          await tx.run('UPDATE users SET cur_group_id = NULL WHERE id = ?', [userId])
        }
      })

      if (!inlineReceipts) {
        receipts.forEach((r) => deleteReceiptFile(r.receipt, uploadsDir))
      }
      const updatedUser = await getUserById(db, userId)
      res.json(await getUserState(db, updatedUser))
    })
  )

  app.post(
    '/api/groups/:id/members',
    requireAuth,
    wrap(async (req, res) => {
      const groupId = Number(req.params.id)
      const { groupRow } = await assertGroupMember(db, groupId, req.user)

      const memberName = typeof req.body.name === 'string' ? req.body.name.trim() : ''
      if (!memberName) throw new AppError(400, 'Enter a member name.')

      const exists = await db.get(
        'SELECT id FROM group_members WHERE group_id = ? AND LOWER(name) = LOWER(?)',
        [groupId, memberName]
      )
      if (exists) throw new AppError(409, `${memberName} is already in this group.`)

      await db.transaction(async (tx) => {
        const posRow = await tx.get(
          'SELECT COALESCE(MAX(position), -1) AS max_pos FROM group_members WHERE group_id = ?',
          [groupId]
        )
        await tx.run('INSERT INTO group_members (group_id, name, position) VALUES (?, ?, ?)', [
          groupId,
          memberName,
          Number(posRow.max_pos) + 1,
        ])
        await addNotificationForGroup(tx, groupId, `${memberName} joined ${groupRow.name}`)
      })

      res.status(201).json(await getUserState(db, req.user))
    })
  )

  // Expenses
  app.post(
    '/api/groups/:id/expenses',
    requireAuth,
    wrap(async (req, res) => {
      const groupId = Number(req.params.id)
      const { groupRow } = await assertGroupMember(db, groupId, req.user)
      const memberRows = await db.all(
        'SELECT name FROM group_members WHERE group_id = ? ORDER BY position ASC, id ASC',
        [groupId]
      )
      const members = memberRows.map((r) => r.name)

      const { title, amt, payer, split, date, cat } = validateExpensePayload(req.body, members)
      const receiptPath = saveReceipt(req.body.receipt, uploadsDir, { inlineOnly: inlineReceipts })

      await db.transaction(async (tx) => {
        await tx.run(
          'INSERT INTO expenses (group_id, title, amt, payer, split_json, date, cat, by_name, receipt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [groupId, title, amt, payer, JSON.stringify(split), date, cat, req.user.name, receiptPath, nowIso()]
        )

        await addNotificationForGroup(
          tx,
          groupId,
          `${req.user.name} added ${title} (${fmt(amt, groupRow.cur)}) in ${groupRow.name}`
        )
      })

      res.status(201).json(await getUserState(db, req.user))
    })
  )

  app.delete(
    '/api/groups/:id/expenses/:expenseId',
    requireAuth,
    wrap(async (req, res) => {
      const groupId = Number(req.params.id)
      const expenseId = Number(req.params.expenseId)
      await assertGroupMember(db, groupId, req.user)

      const exp = await db.get('SELECT * FROM expenses WHERE id = ? AND group_id = ?', [expenseId, groupId])
      if (!exp) throw new AppError(404, 'Expense not found.')

      await db.transaction(async (tx) => {
        await tx.run('DELETE FROM expenses WHERE id = ?', [expenseId])
        await addNotificationForGroup(tx, groupId, `${req.user.name} deleted ${exp.title}`)
      })

      if (!inlineReceipts) {
        deleteReceiptFile(exp.receipt, uploadsDir)
      }
      res.json(await getUserState(db, req.user))
    })
  )

  // Settlements
  app.post(
    '/api/groups/:id/settles',
    requireAuth,
    wrap(async (req, res) => {
      const groupId = Number(req.params.id)
      const { groupRow } = await assertGroupMember(db, groupId, req.user)
      const memberRows = await db.all('SELECT name FROM group_members WHERE group_id = ?', [groupId])
      const members = memberRows.map((r) => r.name)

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

      const date =
        typeof req.body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date) ? req.body.date : today()

      await db.transaction(async (tx) => {
        await tx.run(
          'INSERT INTO settles (group_id, from_member, to_member, amt, status, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [groupId, from, to, amt, 'pending', date, nowIso()]
        )

        await addNotificationForGroup(tx, groupId, `${from} recorded a payment of ${fmt(amt, groupRow.cur)} to ${to}`)
      })

      res.status(201).json(await getUserState(db, req.user))
    })
  )

  app.patch(
    '/api/groups/:id/settles/:settleId/confirm',
    requireAuth,
    wrap(async (req, res) => {
      const groupId = Number(req.params.id)
      const settleId = Number(req.params.settleId)
      const { groupRow } = await assertGroupMember(db, groupId, req.user)

      const settle = await db.get('SELECT * FROM settles WHERE id = ? AND group_id = ?', [settleId, groupId])
      if (!settle) throw new AppError(404, 'Settlement record not found.')

      if (settle.to_member.toLowerCase() !== req.user.name.toLowerCase()) {
        throw new AppError(403, `Only ${settle.to_member} can confirm receiving this payment.`)
      }
      if (settle.status === 'confirmed') {
        return res.json(await getUserState(db, req.user))
      }

      await db.transaction(async (tx) => {
        await tx.run('UPDATE settles SET status = ? WHERE id = ?', ['confirmed', settleId])
        await addNotificationForGroup(
          tx,
          groupId,
          `${settle.to_member} confirmed ${fmt(Number(settle.amt), groupRow.cur)} from ${settle.from_member}`
        )
      })

      res.json(await getUserState(db, req.user))
    })
  )

  // Notifications
  app.post(
    '/api/notifications/read-all',
    requireAuth,
    wrap(async (req, res) => {
      await db.run('UPDATE notifications SET read = 1 WHERE user_id = ?', [Number(req.user.id)])
      res.json(await getUserState(db, req.user))
    })
  )

  // Optional static frontend serving in standalone Node deployments
  if (!isServerless && staticDir && fs.existsSync(staticDir)) {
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
