# MyTurn (frontend)

React + Vite frontend for the MyTurn group expense app.

## Run
```
npm install
npm run dev      # http://localhost:5173
npm run build    # production build in /dist (deploy to Vercel or Netlify)
```

## What works (data saved in the browser's localStorage)
Landing, sign up / log in / reset password, dashboard, create group, my groups, group details
(add members, delete expenses, rename/delete group, WhatsApp share), add expense (equal, exact,
percentage, shares, receipt photo), balances with debt simplification, settle up (UPI link,
record payment, receiver confirms), activity with filters, reports (+ PDF via print),
notifications, profile and settings.

## Not yet (needs a backend)
Shared data across devices, working invite links, real login security, email verification,
Google login, reminders by email. Plan: Supabase. All data access goes through `src/store.jsx`,
so swap `act()` and the reads there for Supabase calls.

## Structure
src/store.jsx (data + split/balance logic), src/App.jsx (routes), src/pages/*.jsx, src/styles.css
