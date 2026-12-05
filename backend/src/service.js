import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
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
    id: Number(row.id),
    name: row.name,
    email: row.email,
    cur: row.cur,
    lang: row.lang,
    notify: Boolean(Number(row.notify)),
    curGroupId: row.cur_group_id != null ? Number(row.cur_group_id) : null,
  }
}

export async function getUserById(db, userId) {
  return db.get('SELECT * FROM users WHERE id = ?', [userId])
}

export async function hydrateGroup(db, groupRow) {
  if (!groupRow) return null
  const groupId = Number(groupRow.id)

  const memberRows = await db.all(
    'SELECT name FROM group_members WHERE group_id = ? ORDER BY position ASC, id ASC',
    [groupId]
  )
  const members = memberRows.map((r) => r.name)

  const expenseRows = await db.all('SELECT * FROM expenses WHERE group_id = ? ORDER BY id ASC', [groupId])
  const expenses = expenseRows.map((e) => ({
    id: Number(e.id),
    title: e.title,
    amt: Number(e.amt),
    payer: e.payer,
    split: JSON.parse(e.split_json),
    date: e.date,
    cat: e.cat,
    by: e.by_name,
    ...(e.receipt ? { receipt: e.receipt } : {}),
  }))

  const settleRows = await db.all('SELECT * FROM settles WHERE group_id = ? ORDER BY id ASC', [groupId])
  const settles = settleRows.map((s) => ({
    id: Number(s.id),
    from: s.from_member,
    to: s.to_member,
    amt: Number(s.amt),
    status: s.status,
    date: s.date,
  }))

  return {
    id: groupId,
    name: groupRow.name,
    type: groupRow.type,
    cur: groupRow.cur,
    icon: groupRow.icon,
    members,
    expenses,
    settles,
  }
}

export async function getUserGroups(db, user) {
  const userId = Number(user.id)
  const rows = await db.all(
    `SELECT g.* FROM groups g
     WHERE EXISTS (
       SELECT 1 FROM group_members gm
       WHERE gm.group_id = g.id AND LOWER(gm.name) = LOWER(?)
     )
     AND (g.is_demo = 0 OR g.owner_user_id = ?)
     ORDER BY g.id ASC`,
    [user.name, userId]
  )

  return Promise.all(rows.map((r) => hydrateGroup(db, r)))
}

export async function getUserNotifications(db, userId) {
  const rows = await db.all(
    'SELECT id, text, date, read FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100',
    [Number(userId)]
  )
  return rows.map((n) => ({
    id: Number(n.id),
    text: n.text,
    date: n.date,
    read: Boolean(Number(n.read)),
  }))
}

export async function getUserState(db, userRow) {
  const user = serializeUser(userRow)
  const [groups, notes] = await Promise.all([
    getUserGroups(db, userRow),
    getUserNotifications(db, userRow.id),
  ])
  const curGroupId = userRow.cur_group_id != null ? Number(userRow.cur_group_id) : null
  const cur = groups.some((g) => g.id === curGroupId) ? curGroupId : (groups[0]?.id ?? null)

  return { user, groups, notes, cur }
}

export async function assertGroupMember(db, groupId, user) {
  const groupRow = await db.get('SELECT * FROM groups WHERE id = ?', [groupId])
  if (!groupRow) {
    throw new AppError(404, 'Group not found.')
  }
  const member = await db.get(
    'SELECT name FROM group_members WHERE group_id = ? AND LOWER(name) = LOWER(?)',
    [groupId, user.name]
  )

  if (!member || (Number(groupRow.is_demo) === 1 && Number(groupRow.owner_user_id) !== Number(user.id))) {
    throw new AppError(403, 'You are not a member of this group.')
  }
  return { groupRow, memberName: member.name }
}

export async function addNotificationForGroup(db, groupId, text) {
  const groupRow = await db.get('SELECT * FROM groups WHERE id = ?', [groupId])
  if (!groupRow) return

  const date = today()
  const createdAt = nowIso()

  if (Number(groupRow.is_demo) === 1 && groupRow.owner_user_id != null) {
    const owner = await db.get('SELECT id, notify FROM users WHERE id = ?', [Number(groupRow.owner_user_id)])
    if (owner && Number(owner.notify) === 1) {
      await db.run(
        'INSERT INTO notifications (user_id, text, date, read, created_at) VALUES (?, ?, ?, 0, ?)',
        [Number(owner.id), text, date, createdAt]
      )
    }
    return
  }

  const users = await db.all(
    `SELECT DISTINCT u.id, u.notify FROM users u
     JOIN group_members gm ON LOWER(gm.name) = LOWER(u.name)
     WHERE gm.group_id = ?`,
    [groupId]
  )

  for (const u of users) {
    if (Number(u.notify) === 1) {
      await db.run(
        'INSERT INTO notifications (user_id, text, date, read, created_at) VALUES (?, ?, ?, 0, ?)',
        [Number(u.id), text, date, createdAt]
      )
    }
  }
}

export async function seedDemoGroup(db, userRow) {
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

  const groupId = await db.insert(
    'INSERT INTO groups (name, type, cur, icon, owner_user_id, is_demo, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
    ['Goa Trip 2026', 'Trip', '₹', '🏖️', Number(userRow.id), createdAt]
  )

  for (let idx = 0; idx < members.length; idx++) {
    await db.run('INSERT INTO group_members (group_id, name, position) VALUES (?, ?, ?)', [
      groupId,
      members[idx],
      idx,
    ])
  }

  const addExp = async (title, amtRupees, payer, who, cat) => {
    const amt = amtRupees * 100
    await db.run(
      'INSERT INTO expenses (group_id, title, amt, payer, split_json, date, cat, by_name, receipt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)',
      [groupId, title, amt, payer, JSON.stringify(equalSplit(amt, who)), d, cat, payer, createdAt]
    )
  }

  await addExp('Dinner', 2000, payerOne, members, 'Food')
  await addExp('Petrol', 1500, payerTwo, [userRow.name, payerTwo, members[3]], 'Travel')
  await addExp('Hotel', 1000, userRow.name, members, 'Stay')

  await db.run('UPDATE users SET cur_group_id = ? WHERE id = ?', [groupId, Number(userRow.id)])
  return groupId
}

export function saveReceipt(receipt, uploadsDir, { inlineOnly = false } = {}) {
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
  const buffer = Buffer.from(match[2], 'base64')
  if (buffer.length > 500 * 1024) {
    throw new AppError(400, 'Receipt must be under 400 KB.')
  }
  if (inlineOnly) {
    return receipt
  }
  const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase()
  fs.mkdirSync(uploadsDir, { recursive: true })
  const filename = `${crypto.randomUUID()}.${ext}`
  fs.writeFileSync(path.join(uploadsDir, filename), buffer)
  return `/uploads/${filename}`
}

export function deleteReceiptFile(receiptPath, uploadsDir) {
  if (!receiptPath || !receiptPath.startsWith('/uploads/') || !uploadsDir) return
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

export async function renameUserReferences(db, oldName, newName) {
  await db.run('UPDATE group_members SET name = ? WHERE name = ?', [newName, oldName])
  await db.run('UPDATE expenses SET payer = ? WHERE payer = ?', [newName, oldName])
  await db.run('UPDATE expenses SET by_name = ? WHERE by_name = ?', [newName, oldName])
  await db.run('UPDATE settles SET from_member = ? WHERE from_member = ?', [newName, oldName])
  await db.run('UPDATE settles SET to_member = ? WHERE to_member = ?', [newName, oldName])

  const expenses = await db.all('SELECT id, split_json FROM expenses')
  for (const exp of expenses) {
    const split = JSON.parse(exp.split_json)
    if (Object.prototype.hasOwnProperty.call(split, oldName)) {
      const nextSplit = {}
      for (const [k, v] of Object.entries(split)) {
        nextSplit[k === oldName ? newName : k] = v
      }
      await db.run('UPDATE expenses SET split_json = ? WHERE id = ?', [
        JSON.stringify(nextSplit),
        Number(exp.id),
      ])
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
