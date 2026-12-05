import {useState} from 'react'
import {Link,useNavigate} from 'react-router-dom'
import {useStore,net,fmt} from '../store.jsx'

export function Dashboard(){const {user,groups}=useStore()
  let owe=0,get=0;groups.forEach(g=>{const v=net(g)[user.name]||0;v<0?owe-=v:get+=v})
  const ex=groups.flatMap(g=>g.expenses.map(e=>({...e,g:g.name,s:g.cur}))).sort((a,b)=>b.id-a.id).slice(0,4)
  const st=groups.flatMap(g=>g.settles.map(s=>({...s,g:g.name,s:g.cur}))).sort((a,b)=>b.id-a.id).slice(0,4)
  return <><div className="grid"><div className="card stat"><span className="mute">You owe</span><span className="big owe">{fmt(owe)}</span></div>
    <div className="card stat"><span className="mute">Others owe you</span><span className="big get">{fmt(get)}</span></div></div>
    <div style={{margin:'24px 0'}}><Link className="btn gold" to="/groups/new">+ Create group</Link> <Link className="btn" to="/add">Add expense</Link></div>
    <h2 style={{margin:'8px 0 14px'}}>Active groups</h2><GroupCards/>
    <div className="grid" style={{marginTop:28}}><div className="card"><h3>Recent expenses</h3>{ex.length?ex.map(e=><div className="row" key={e.id}><span>{e.title}<br/><small className="mute">{e.g} · {e.payer} paid</small></span><span className="r">{fmt(e.amt,e.s)}</span></div>):<div className="empty">No expenses yet.</div>}</div>
    <div className="card"><h3>Recent settlements</h3>{st.length?st.map(s=><div className="row" key={s.id}><span>{s.from} → {s.to}<br/><small className="mute">{s.g} · {s.status}</small></span><span className="r">{fmt(s.amt,s.s)}</span></div>):<div className="empty">No payments yet.</div>}</div></div></>}

function GroupCards(){const {user,groups,setCurrentGroup}=useStore(),nav=useNavigate()
  return <div className="grid">{groups.map(g=>{const v=net(g)[user.name]||0
    return <div className="card" key={g.id}><h3>{g.icon} {g.name}</h3><p><span className="pill">{g.type}</span> <span className="pill">{g.members.length} members</span></p>
      <p className={v<0?'owe':v>0?'get':'mute'}>{v<0?'You owe '+fmt(v,g.cur):v>0?'You get back '+fmt(v,g.cur):'All settled'}</p>
      <button className="sm" onClick={()=>{setCurrentGroup(g.id);nav('/group')}}>Open</button></div>})}
    {!groups.length&&<div className="card empty">No groups yet. Create your first one.</div>}</div>}

export const Groups=()=><><h2 style={{marginBottom:14}}>My groups</h2><GroupCards/><p><Link className="btn gold" to="/groups/new">+ Create group</Link></p></>

const ICONS=['🏖️','🏠','🍕','🎉','🚌','🎓','💼','🎬']
export function CreateGroup(){const {user,createGroup}=useStore(),nav=useNavigate()
  const [f,setF]=useState({name:'',type:'Trip',cur:'₹',icon:'🏖️',mem:''}),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false)
  const set=k=>e=>setF({...f,[k]:e.target.value})
  async function go(){if(busy)return
    const members=[...new Set([user.name,...f.mem.split(',').map(x=>x.trim()).filter(Boolean)])]
    if(!f.name.trim())return setMsg('Give the group a name.');if(members.length<2)return setMsg('Add at least one friend.')
    setMsg('');setBusy(true)
    try{
      await createGroup({name:f.name.trim(),type:f.type,cur:f.cur,icon:f.icon,members})
      nav('/group')
    }catch(err){setMsg(err.message)}finally{setBusy(false)}}
  return <div className="card" style={{maxWidth:640}}><h2>Create group</h2>
    <div className="two"><div><label htmlFor="gn">Group name</label><input id="gn" value={f.name} onChange={set('name')} placeholder="Goa Trip 2026"/></div>
    <div><label htmlFor="gt">Type</label><select id="gt" value={f.type} onChange={set('type')}>{['Trip','Roommates','Food','Event','Other'].map(t=><option key={t}>{t}</option>)}</select></div></div>
    <div className="two"><div><label htmlFor="gc">Currency</label><select id="gc" value={f.cur} onChange={set('cur')}><option value="₹">₹ INR</option><option value="$">$ USD</option><option value="€">€ EUR</option><option value="£">£ GBP</option></select></div>
    <div><label>Group icon</label><div className="chips">{ICONS.map(i=><button key={i} className={'chip '+(f.icon===i?'on':'')} onClick={()=>setF({...f,icon:i})}>{i}</button>)}</div></div></div>
    <label htmlFor="gm">Friends’ names, separated by commas</label><input id="gm" value={f.mem} onChange={set('mem')} placeholder="Rahul, Aman, Jay"/>
    <div className="msg" role="alert">{msg}</div><button onClick={go} disabled={busy}>{busy?'Creating...':'Create group'}</button></div>}
