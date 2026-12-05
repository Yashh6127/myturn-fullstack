import {useEffect,useState} from 'react'
import {Link,useNavigate,useParams} from 'react-router-dom'
import {useStore,net,fmt,equal,today,CATS,wa} from '../store.jsx'
const NoGroup=()=><div className="card empty">Create a group first. <Link to="/groups/new">Create group</Link></div>

export function GroupPage(){const {user,group:g,addMember,deleteExpense,renameGroup,deleteGroup}=useStore(),nav=useNavigate()
  const [nm,setNm]=useState(''),[copied,setCopied]=useState(false),[rn,setRn]=useState(''),[msg,setMsg]=useState(''),[openRec,setOpenRec]=useState({})
  if(!g)return <NoGroup/>
  const n=net(g),tot=g.expenses.reduce((a,e)=>a+e.amt,0),link=location.href.split('#')[0]+'#/join/'+g.id
  const summary=`${g.name} – total ${fmt(tot,g.cur)}\n`+g.members.map(m=>`${m}: ${n[m]<0?'owes '+fmt(n[m],g.cur):n[m]>0?'gets '+fmt(n[m],g.cur):'settled'}`).join('\n')+'\nvia MyTurn'
  const addM=async()=>{const x=nm.trim();if(!x||g.members.includes(x))return;setMsg('');try{await addMember(g.id,x);setNm('')}catch(err){setMsg(err.message)}}
  const del=async id=>{setMsg('');try{await deleteExpense(g.id,id)}catch(err){setMsg(err.message)}}
  return <><h2>{g.icon} {g.name}</h2><p className="mute">{g.type} · Total spent {fmt(tot,g.cur)}</p>
  {msg&&<div className="msg" role="alert">{msg}</div>}
  <div className="grid"><div className="card"><h3>Members</h3>{g.members.map(m=><div className="row" key={m}><span>{m}{m===user.name?' (you)':''}</span><span className={'r '+(n[m]<0?'owe':n[m]>0?'get':'mute')}>{n[m]<0?'owes '+fmt(n[m],g.cur):n[m]>0?'gets '+fmt(n[m],g.cur):'settled'}</span></div>)}
    <label htmlFor="am">Add a member</label><div style={{display:'flex',gap:8}}><input id="am" value={nm} onChange={e=>setNm(e.target.value)} onKeyDown={e=>e.key==='Enter'&&addM()} placeholder="Name"/><button className="sm" onClick={addM}>Add</button></div>
    <label htmlFor="il">Invite link</label><input id="il" readOnly value={link} onClick={e=>e.target.select()}/>
    <p style={{display:'flex',gap:8,flexWrap:'wrap'}}><button className="sm ghost" onClick={()=>{navigator.clipboard?.writeText(link);setCopied(true)}}>{copied?'Copied':'Copy link'}</button><a className="btn sm" style={{padding:'6px 10px',fontSize:'.68rem'}} href={wa(summary)} target="_blank" rel="noreferrer">Share on WhatsApp</a></p>
    <p className="mute" style={{fontSize:'.8rem'}}>Anyone with this link can preview and join {g.name}.</p></div>
  <div className="card"><h3>Expense history</h3>{g.expenses.length?[...g.expenses].reverse().map(e=><div className="row" key={e.id}><span>{e.title}<br/><small className="mute">{e.payer} paid · {e.cat} · {e.date} · added by {e.by}</small>{e.receipt&&(e.receipt.startsWith('data:')?<><br/><button type="button" className="sm ghost" style={{marginTop:4}} onClick={()=>setOpenRec(r=>({...r,[e.id]:!r[e.id]}))}>{openRec[e.id]?'Hide receipt':'View receipt'}</button>{openRec[e.id]&&<div><img className="rec" src={e.receipt} alt={'Receipt for '+e.title}/></div>}</>:<><br/><a href={e.receipt} target="_blank" rel="noreferrer">View receipt</a></>)}</span>
    <span className="r">{fmt(e.amt,g.cur)}<br/><button className="sm ghost" onClick={()=>del(e.id)} aria-label={'Delete '+e.title}>Delete</button></span></div>):<div className="empty">No expenses yet.</div>}
    <p><button className="sm" onClick={()=>nav('/add')}>Add expense</button></p></div></div>
  <div className="card" style={{marginTop:22}}><h3>Group settings</h3><div className="two"><div><label htmlFor="rn">Rename group</label><input id="rn" value={rn} onChange={e=>setRn(e.target.value)} placeholder={g.name}/></div>
    <div style={{alignSelf:'end'}}><button className="sm" onClick={async()=>{if(rn.trim()){try{await renameGroup(g.id,rn.trim());setRn('')}catch(err){setMsg(err.message)}}}}>Rename</button> <button className="sm ghost" onClick={async()=>{if(confirm('Delete this group and all its expenses?')){try{await deleteGroup(g.id);nav('/groups')}catch(err){setMsg(err.message)}}}}>Delete group</button></div></div></div></>}

export function AddExpense(){const {user,group:g,addExpense}=useStore(),nav=useNavigate()
  const [f,setF]=useState({title:'',amt:'',payer:user.name,mode:'equal',date:today(),cat:'Food',receipt:''})
  const [on,setOn]=useState({}),[vals,setVals]=useState({}),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false)
  if(!g)return <NoGroup/>
  const set=k=>e=>setF({...f,[k]:e.target.value})
  const isOn=m=>on[m]!==false,who=g.members.filter(isOn),amt=Math.round((+f.amt||0)*100),eq=equal(amt,who)
  const pick=e=>{const file=e.target.files[0];if(!file)return;if(file.size>400000)return setMsg('Receipt must be under 400 KB.')
    const r=new FileReader();r.onload=()=>setF(x=>({...x,receipt:r.result}));r.readAsDataURL(file)}
  async function save(){if(busy)return
    if(!f.title.trim())return setMsg('Add a title, like Dinner.');if(amt<=0)return setMsg('Enter an amount above zero.');if(!who.length)return setMsg('Pick at least one person who shared it.')
    const v=m=>+vals[m]||0;let split
    if(f.mode==='equal')split=eq
    else if(f.mode==='exact'){split={};who.forEach(m=>split[m]=Math.round(v(m)*100));const t=Object.values(split).reduce((a,b)=>a+b,0);if(t!==amt)return setMsg(`Amounts add up to ${fmt(t,g.cur)}, but the expense is ${fmt(amt,g.cur)}.`)}
    else if(f.mode==='pct'){const t=who.reduce((a,m)=>a+v(m),0);if(Math.abs(t-100)>.01)return setMsg(`Percentages add up to ${t}%. They must total 100%.`)
      split={};let used=0;who.forEach((m,i)=>{const x=i===who.length-1?amt-used:Math.round(amt*v(m)/100);split[m]=x;used+=x})}
    else{const t=who.reduce((a,m)=>a+v(m),0);if(t<=0)return setMsg('Enter shares for each person, like 1, 2, 1.');split={};let used=0;who.forEach((m,i)=>{const x=i===who.length-1?amt-used:Math.round(amt*v(m)/t);split[m]=x;used+=x})}
    setMsg('');setBusy(true)
    try{
      await addExpense(g.id,{title:f.title.trim(),amt,payer:f.payer,split,date:f.date,cat:f.cat,receipt:f.receipt||undefined})
      nav('/group')
    }catch(err){setMsg(err.message)}finally{setBusy(false)}}
  const unit={exact:g.cur,pct:'%',shares:'shares'}[f.mode]
  return <div className="card" style={{maxWidth:700}}><h2>Add expense</h2>
  <div className="two"><div><label htmlFor="et">What was it for?</label><input id="et" value={f.title} onChange={set('title')} placeholder="Dinner"/></div><div><label htmlFor="ea">Amount ({g.cur})</label><input id="ea" type="number" min="0" step="0.01" value={f.amt} onChange={set('amt')} placeholder="2000"/></div></div>
  <div className="two"><div><label htmlFor="ep">Paid by</label><select id="ep" value={f.payer} onChange={set('payer')}>{g.members.map(m=><option key={m}>{m}</option>)}</select></div>
  <div><label htmlFor="em">Split</label><select id="em" value={f.mode} onChange={set('mode')}><option value="equal">Equally</option><option value="exact">By exact amount</option><option value="pct">By percentage</option><option value="shares">By shares</option></select></div></div>
  <div className="two"><div><label htmlFor="ed">Date</label><input id="ed" type="date" value={f.date} onChange={set('date')}/></div><div><label htmlFor="ec">Category</label><select id="ec" value={f.cat} onChange={set('cat')}>{CATS.map(c=><option key={c}>{c}</option>)}</select></div></div>
  <label>Who shared it?</label>{g.members.map(m=><div className="row" key={m}><label style={{margin:0,display:'flex',gap:10,alignItems:'center',color:'var(--ink)'}}><input type="checkbox" style={{width:'auto'}} checked={isOn(m)} onChange={e=>setOn({...on,[m]:e.target.checked})}/>{m}</label>
    {f.mode==='equal'?<span className="mute">{isOn(m)&&amt?fmt(eq[m],g.cur):''}</span>:isOn(m)&&<input style={{maxWidth:130}} type="number" min="0" step="0.01" placeholder={unit} aria-label={m+' '+unit} value={vals[m]||''} onChange={e=>setVals({...vals,[m]:e.target.value})}/>}</div>)}
  <label htmlFor="er">Receipt photo (optional)</label><input id="er" type="file" accept="image/*" onChange={pick}/>{f.receipt&&<img className="rec" src={f.receipt} alt="Receipt preview"/>}
  <div className="msg" role="alert">{msg}</div><button onClick={save} disabled={busy}>{busy?'Saving...':'Save expense'}</button></div>}

export function JoinGroup(){
  const {id}=useParams(),nav=useNavigate(),{user,groups,fetchInvite,joinGroup,setCurrentGroup}=useStore()
  const [invite,setInvite]=useState(null),[err,setErr]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{
    let active=true
    fetchInvite(id).then(d=>{if(active)setInvite(d.group)}).catch(e=>{if(active)setErr(e.message)})
    return()=>{active=false}
  },[id,fetchInvite])

  const already=user&&groups.some(g=>g.id===Number(id))
  const nextQuery=`?next=${encodeURIComponent('/join/'+id)}`

  async function onJoin(){if(busy)return;setBusy(true);setErr('')
    try{
      if(already){await setCurrentGroup(Number(id))}
      else{await joinGroup(id)}
      nav('/group')
    }catch(e){setErr(e.message)}finally{setBusy(false)}
  }

  return <div className="wrap" style={{maxWidth:520}}><header className="top"><Link className="logo" to="/">MyTurn</Link></header>
    <div className="card">
      {err&&!invite&&<><div className="msg" role="alert">{err}</div><p><Link className="btn" to="/">Go home</Link></p></>}
      {!invite&&!err&&<div className="empty">Loading invite...</div>}
      {invite&&<>
        <h2>{invite.icon} {invite.name}</h2>
        <p><span className="pill">{invite.type}</span> <span className="pill">{invite.members.length} members</span> <span className="pill">{invite.cur}</span></p>
        <p className="mute">Members: {invite.members.join(', ')}</p>
        {err&&<div className="msg" role="alert">{err}</div>}
        {user
          ?<button className="gold" onClick={onJoin} disabled={busy}>{busy?'Joining...':already?'Open group':'Join group'}</button>
          :<div style={{display:'flex',gap:10,flexWrap:'wrap',marginTop:14}}>
            <Link className="btn gold" to={'/signup'+nextQuery}>Sign up to join</Link>
            <Link className="btn ghost" to={'/login'+nextQuery}>Log in</Link>
          </div>}
      </>}
    </div>
  </div>
}
