import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { withTransaction } from './db.js'
import { equalSplit, fmt, nowIso, today } from './utils.js'

export class AppError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function serializeUser(row) {
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    cur: row.cur,
    lang: row.lang,
    notify: Boolean(row.notify),
    curGroupId: row.cur_group_id ?? null,
  }
}

export function getUserById(db, userId) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(userId) || null
}

export function hydrateGroup(db, groupRow) {
  if (!groupRow) return null
  const members = db
    .prepare('SELECT name FROM group_members WHERE group_id = ? ORDER BY position ASC, id ASC')
    .all(groupRow.id)
    .map((r) => r.name)

  const expenses = db
    .prepare('SELECT * FROM expenses WHERE group_id = ? ORDER BY id ASC')
    .all(groupRow.id)
    .map((e) => ({
      id: e.id,
      title: e.title,
      amt: e.amt,
      payer: e.payer,
      split: JSON.parse(e.split_json),
      date: e.date,
      cat: e.cat,
      by: e.by_name,
      ...(e.receipt ? { receipt: e.receipt } : {}),
    }))

  const settles = db
    .prepare('SELECT * FROM settles WHERE group_id = ? ORDER BY id ASC')
    .all(groupRow.id)
    .map((s) => ({
      id: s.id,
      from: s.from_member,
      to: s.to_member,
      amt: s.amt,
      status: s.status,
      date: s.date,
    }))

  return {
    id: groupRow.id,
    name: groupRow.name,
    type: groupRow.type,
    cur: groupRow.cur,
    icon: groupRow.icon,
    members,
    expenses,
    settles,
  }
}

export function getUserGroups(db, user) {
  const rows = db
    .prepare(
      `SELECT g.* FROM groups g
       WHERE EXISTS (
         SELECT 1 FROM group_members gm
         WHERE gm.group_id = g.id AND LOWER(gm.name) = LOWER(?)
       )
       AND (g.is_demo = 0 OR g.owner_user_id = ?)
       ORDER BY g.id ASC`
    )
    .all(user.name, user.id)

  return rows.map((r) => hydrateGroup(db, r))
}

export function getUserNotifications(db, userId) {
  return db
    .prepare('SELECT id, text, date, read FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100')
    .all(userId)
    .map((n) => ({
      id: n.id,
      text: n.text,
      date: n.date,
      read: Boolean(n.read),
    }))
}

export function getUserState(db, userRow) {
  const user = serializeUser(userRow)
  const groups = getUserGroups(db, userRow)
  const notes = getUserNotifications(db, userRow.id)
  const cur = groups.some((g) => g.id === userRow.cur_group_id)
    ? userRow.cur_group_id
    : (groups[0]?.id ?? null)

  return { user, groups, notes, cur }
}

export function assertGroupMember(db, groupId, user) {
  const groupRow = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId)
  if (!groupRow) {
    throw new AppError(404, 'Group not found.')
  }
  const member = db
    .prepare('SELECT name FROM group_members WHERE group_id = ? AND LOWER(name) = LOWER(?)')
    .get(groupId, user.name)

  if (!member || (groupRow.is_demo && groupRow.owner_user_id !== user.id)) {
    throw new AppError(403, 'You are not a member of this group.')
  }
  return { groupRow, memberName: member.name }
}

export function addNotificationForGroup(db, groupId, text) {
  const groupRow = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId)
  if (!groupRow) return

  const date = today()
  const createdAt = nowIso()

  if (groupRow.is_demo && groupRow.owner_user_id) {
    const owner = db.prepare('SELECT id, notify FROM users WHERE id = ?').get(groupRow.owner_user_id)
    if (owner && owner.notify) {
      db.prepare('INSERT INTO notifications (user_id, text, date, read, created_at) VALUES (?, ?, ?, 0, ?)').run(
        owner.id,
        text,
        date,
        createdAt
      )
    }
    return
  }

  const users = db
    .prepare(
      `SELECT DISTINCT u.id, u.notify FROM users u
       JOIN group_members gm ON LOWER(gm.name) = LOWER(u.name)
       WHERE gm.group_id = ?`
    )
    .all(groupId)

  const insertStmt = db.prepare(
    'INSERT INTO notifications (user_id, text, date, read, created_at) VALUES (?, ?, ?, 0, ?)'
  )
  for (const u of users) {
    if (u.notify) {
      insertStmt.run(u.id, text, date, createdAt)
    }
  }
}

export function seedDemoGroup(db, userRow) {
  const createdAt = nowIso()
  const d = today()
  const defaultFriends = ['Rahul', 'Aman', 'Jay', 'Meera', 'Priya']
  const seen = new Set([userRow.name.toLowerCase()])
  const members = [userRow.name]
  for (const friend of defaultFriends) {
    if (members.length >= 5) break
    if (!seen.has(friend.toLowerCase())) {
      seen.add(friend.toLowerCase())
      members.push(friend)
    }
  }
  const payerOne = members[1]
  const payerTwo = members[2]

  const res = db
    .prepare(
      'INSERT INTO groups (name, type, cur, icon, owner_user_id, is_demo, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)'
    )
    .run('Goa Trip 2026', 'Trip', '₹', '🏖️', userRow.id, createdAt)

  const groupId = Number(res.lastInsertRowid)
  const insertMem = db.prepare('INSERT INTO group_members (group_id, name, position) VALUES (?, ?, ?)')
  members.forEach((m, idx) => insertMem.run(groupId, m, idx))

  const insertExp = db.prepare(
    'INSERT INTO expenses (group_id, title, amt, payer, split_json, date, cat, by_name, receipt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)'
  )
  const addExp = (title, amtRupees, payer, who, cat) => {
    const amt = amtRupees * 100
    insertExp.run(groupId, title, amt, payer, JSON.stringify(equalSplit(amt, who)), d, cat, payer, createdAt)
  }

  addExp('Dinner', 2000, payerOne, members, 'Food')
  addExp('Petrol', 1500, payerTwo, [userRow.name, payerTwo, members[3]], 'Travel')
  addExp('Hotel', 1000, userRow.name, members, 'Stay')

  db.prepare('UPDATE users SET cur_group_id = ? WHERE id = ?').run(groupId, userRow.id)
  return groupId
}

export function saveReceiptIfDataUrl(receipt, uploadsDir) {
  if (!receipt) return null
  if (typeof receipt !== 'string') {
    throw new AppError(400, 'Invalid receipt format.')
  }
  if (receipt.startsWith('/uploads/')) {
    return receipt
  }
  const match = receipt.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i)
  if (!match) {
    throw new AppError(400, 'Receipt must be a valid PNG, JPG, WEBP, or GIF image.')
  }
  const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase()
  const buffer = Buffer.from(match[2], 'base64')
  if (buffer.length > 500 * 1024) {
    throw new AppError(400, 'Receipt must be under 400 KB.')
  }
  fs.mkdirSync(uploadsDir, { recursive: true })
  const filename = `${crypto.randomUUID()}.${ext}`
  fs.writeFileSync(path.join(uploadsDir, filename), buffer)
  return `/uploads/${filename}`
}

export function deleteReceiptFile(receiptPath, uploadsDir) {
  if (!receiptPath || !receiptPath.startsWith('/uploads/')) return
  const filename = path.basename(receiptPath)
  const fullPath = path.join(uploadsDir, filename)
  try {
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath)
    }
  } catch {
    // Ignore cleanup errors
  }
}

export function renameUserReferences(db, oldName, newName) {
  db.prepare('UPDATE group_members SET name = ? WHERE name = ?').run(newName, oldName)
  db.prepare('UPDATE expenses SET payer = ? WHERE payer = ?').run(newName, oldName)
  db.prepare('UPDATE expenses SET by_name = ? WHERE by_name = ?').run(newName, oldName)
  db.prepare('UPDATE settles SET from_member = ? WHERE from_member = ?').run(newName, oldName)
  db.prepare('UPDATE settles SET to_member = ? WHERE to_member = ?').run(newName, oldName)

  const expenses = db.prepare('SELECT id, split_json FROM expenses').all()
  const updateSplit = db.prepare('UPDATE expenses SET split_json = ? WHERE id = ?')
  for (const exp of expenses) {
    const split = JSON.parse(exp.split_json)
    if (Object.prototype.hasOwnProperty.call(split, oldName)) {
      const nextSplit = {}
      for (const [k, v] of Object.entries(split)) {
        nextSplit[k === oldName ? newName : k] = v
      }
      updateSplit.run(JSON.stringify(nextSplit), exp.id)
    }
  }
}

export function validateExpensePayload(body, members) {
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  if (!title) throw new AppError(400, 'Add a title, like Dinner.')

  const amt = Number(body.amt)
  if (!Number.isInteger(amt) || amt <= 0) {
    throw new AppError(400, 'Enter an amount above zero.')
  }

  const payer = typeof body.payer === 'string' ? body.payer.trim() : ''
  if (!members.includes(payer)) {
    throw new AppError(400, 'Payer must be a member of the group.')
  }

  const split = body.split
  if (!split || typeof split !== 'object' || Array.isArray(split)) {
    throw new AppError(400, 'Pick at least one person who shared it.')
  }

  const keys = Object.keys(split)
  if (!keys.length) {
    throw new AppError(400, 'Pick at least one person who shared it.')
  }

  let total = 0
  const cleanSplit = {}
  for (const k of keys) {
    if (!members.includes(k)) {
      throw new AppError(400, `Unknown group member in split: ${k}`)
    }
    const share = Number(split[k])
    if (!Number.isInteger(share) || share < 0) {
      throw new AppError(400, 'Split amounts must be valid non-negative integers.')
    }
    cleanSplit[k] = share
    total += share
  }

  if (total !== amt) {
    throw new AppError(400, `Split amounts add up to ${fmt(total)}, but the expense is ${fmt(amt)}.`)
  }

  const date = typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : today()
  const cat = typeof body.cat === 'string' && body.cat.trim() ? body.cat.trim() : 'Other'

  return { title, amt, payer, split: cleanSplit, date, cat }
}
