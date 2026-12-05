import {useState} from 'react'
import {useNavigate} from 'react-router-dom'
import {useStore,fmt} from '../store.jsx'

export function Reports(){const {group:g}=useStore()
  if(!g)return <div className="card empty">Create a group first.</div>
  const tot=g.expenses.reduce((a,e)=>a+e.amt,0)
  const by=(key)=>{const o={};g.expenses.forEach(e=>{const k=key(e);o[k]=(o[k]||0)+e.amt});return Object.entries(o).sort((a,b)=>b[1]-a[1])}
  const Bars=({rows})=>rows.length?rows.map(([k,v])=><div key={k}><div className="row" style={{border:0,padding:'4px 0'}}><span>{k}</span><span className="r">{fmt(v,g.cur)}</span></div><div className="bar" style={{width:(tot?v/tot*100:0)+'%'}}/></div>):<div className="empty">No data yet.</div>
  return <><div style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:10}}><h2>Reports: {g.name}</h2><button className="noprint" onClick={()=>window.print()}>Download PDF</button></div>
  <p className="mute">Total group spending: <b>{fmt(tot,g.cur)}</b> across {g.expenses.length} expenses</p>
  <div className="grid"><div className="card"><h3>By category</h3><Bars rows={by(e=>e.cat)}/></div><div className="card"><h3>Paid by member</h3><Bars rows={by(e=>e.payer)}/></div>
  <div className="card"><h3>By month</h3><Bars rows={by(e=>e.date.slice(0,7))}/></div></div>
  <p className="mute noprint" style={{fontSize:'.8rem'}}>“Download PDF” opens your browser’s print window. Choose “Save as PDF”.</p></>}

export function Notifications(){const {S,markNotificationsRead}=useStore()
  return <><div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:10,flexWrap:'wrap'}}><h2>Notifications</h2>
    <button className="sm" onClick={()=>markNotificationsRead()}>Mark all as read</button></div>
  <div className="card" style={{marginTop:14}}>{S.notes.length?S.notes.map(n=><div className="row" key={n.id}><span style={{fontWeight:n.read?400:700}}>{n.text}<br/><small className="mute">{n.date}</small></span>{!n.read&&<span className="pill">New</span>}</div>):<div className="empty">No notifications yet. Group activity shows up here.</div>}</div></>}

export function Settings(){const {user,updateProfile,changePassword,deleteAccount}=useStore(),nav=useNavigate()
  const [f,setF]=useState({name:user.name,email:user.email,cur:user.cur,lang:user.lang,notify:user.notify}),[pw,setPw]=useState({a:'',b:''}),[m1,setM1]=useState(''),[m2,setM2]=useState('')
  const set=k=>e=>setF({...f,[k]:e.target.value})
  async function saveP(){const name=f.name.trim(),email=f.email.trim().toLowerCase()
    if(!name)return setM1('Name cannot be empty.');if(!/^\S+@\S+\.\S+$/.test(email))return setM1('Enter a valid email.')
    try{await updateProfile({name,email,cur:f.cur,lang:f.lang,notify:f.notify});setM1('Saved.')}catch(err){setM1(err.message)}}
  async function chPw(){if(!pw.a)return setM2('Enter your current password.');if(pw.b.length<6)return setM2('New password must be at least 6 characters.')
    try{await changePassword(pw.a,pw.b);setPw({a:'',b:''});setM2('Password changed.')}catch(err){setM2(err.message)}}
  async function del(){if(confirm('Delete your account? This cannot be undone.')){await deleteAccount();nav('/')}}
  return <div className="grid"><div className="card"><h2>Profile</h2><span className="avatar">{user.name[0].toUpperCase()}</span>
    <label htmlFor="pn">Name</label><input id="pn" value={f.name} onChange={set('name')}/><label htmlFor="pe">Email</label><input id="pe" type="email" value={f.email} onChange={set('email')}/>
    <div className="two"><div><label htmlFor="pc">Default currency</label><select id="pc" value={f.cur} onChange={set('cur')}><option value="₹">₹ INR</option><option value="$">$ USD</option><option value="€">€ EUR</option></select></div>
    <div><label htmlFor="pl">Language</label><select id="pl" value={f.lang} onChange={set('lang')}><option>English</option><option>हिन्दी</option><option>ગુજરાતી</option></select></div></div>
    <label style={{display:'flex',gap:10,alignItems:'center',color:'var(--ink)'}}><input type="checkbox" style={{width:'auto'}} checked={f.notify} onChange={e=>setF({...f,notify:e.target.checked})}/>Notify me about group activity</label>
    <div className={'msg'} role="status" style={{color:m1==='Saved.'?'var(--get)':undefined}}>{m1}</div><button onClick={saveP}>Save profile</button>
    <p className="mute" style={{fontSize:'.8rem'}}>Hindi and Gujarati are saved as a preference. Translated screens are a later phase.</p></div>
  <div><div className="card"><h2>Change password</h2><label htmlFor="o">Current password</label><input id="o" type="password" value={pw.a} onChange={e=>setPw({...pw,a:e.target.value})}/>
    <label htmlFor="nw">New password</label><input id="nw" type="password" value={pw.b} onChange={e=>setPw({...pw,b:e.target.value})}/><div className="msg" role="status" style={{color:m2==='Password changed.'?'var(--get)':undefined}}>{m2}</div><button onClick={chPw}>Change password</button></div>
  <div className="card" style={{marginTop:22}}><h2>Delete account</h2><p className="mute">Permanently removes your MyTurn account.</p><button className="ghost" onClick={del}>Delete account</button></div></div></div>}
