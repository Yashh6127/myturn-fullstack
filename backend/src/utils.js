export const CATS = ['Food', 'Travel', 'Stay', 'Tickets', 'Other']
export const GROUP_TYPES = ['Trip', 'Roommates', 'Food', 'Event', 'Other']
export const CURRENCIES = ['₹', '$', '€', '£']
export const LANGUAGES = ['English', 'हिन्दी', 'ગુજરાતી']

export function today() {
  return new Date().toISOString().slice(0, 10)
}

export function nowIso() {
  return new Date().toISOString()
}

export function fmt(paise, symbol = '₹') {
  return (
    symbol +
    (Math.abs(paise) / 100).toLocaleString('en-IN', {
      minimumFractionDigits: paise % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    })
  )
}

export function equalSplit(amount, names) {
  const n = names.length
  const base = Math.floor(amount / n)
  const rem = amount % n
  const out = {}
  names.forEach((m, i) => {
    out[m] = base + (i < rem ? 1 : 0)
  })
  return out
}

export function isValidEmail(email) {
  return typeof email === 'string' && /^\S+@\S+\.\S+$/.test(email.trim())
}
