import {useState} from 'react'
import {Link} from 'react-router-dom'
import {useStore,net,simplify,fmt,today,CATS,wa} from '../store.jsx'

export function Balances(){const {user,group:g,recordSettle,confirmSettle}=useStore()
  const [f,setF]=useState({from:user.name,to:'',amt:'',upi:''}),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false)
  if(!g)return <div className="card empty">Create a group first. <Link to="/groups/new">Create group</Link></div>
  const n=net(g),sug=simplify(n),pend=g.settles.filter(s=>s.status==='pending'),to=f.to||g.members.find(m=>m!==f.from)
  const set=k=>e=>setF({...f,[k]:e.target.value}),amt=Math.round((+f.amt||0)*100)
  const check=()=>{if(f.from===to){setMsg('Choose two different people.');return 0}if(amt<=0){setMsg('Enter the amount paid.');return 0}setMsg('');return 1}
  const upi=()=>{if(!check())return;if(!f.upi.trim())return setMsg('Add the receiver’s UPI ID to open a payment app.')
    location.href=`upi://pay?pa=${encodeURIComponent(f.upi.trim())}&pn=${encodeURIComponent(to)}&am=${(amt/100).toFixed(2)}&cu=INR&tn=${encodeURIComponent('MyTurn - '+g.name)}`}
  const rec=async()=>{if(busy||!check())return;setBusy(true)
    try{await recordSettle(g.id,{from:f.from,to,amt,date:today()});setF({...f,amt:''})}catch(err){setMsg(err.message)}finally{setBusy(false)}}
  const conf=async id=>{setMsg('');try{await confirmSettle(g.id,id)}catch(err){setMsg(err.message)}}
  const mine=sug.filter(s=>s.to===user.name),iowe=sug.filter(s=>s.from===user.name)
  return <><h2>Balances</h2><div className="grid" style={{marginTop:14}}>
  <div className="card"><h3>People who owe you</h3>{mine.length?mine.map((s,i)=><div className="row" key={i}><span>{s.from}</span><span className="r get">{fmt(s.amt,g.cur)} <a className="btn sm" style={{padding:'6px 10px',fontSize:'.68rem'}} target="_blank" rel="noreferrer" href={wa(`Hi ${s.from}, a reminder from MyTurn: you owe me ${fmt(s.amt,g.cur)} for ${g.name}.`)}>Remind</a></span></div>):<div className="empty">Nobody owes you.</div>}
    <h3 style={{marginTop:18}}>People you owe</h3>{iowe.length?iowe.map((s,i)=><div className="row" key={i}><span>{s.to}</span><span className="r owe">{fmt(s.amt,g.cur)} <button className="sm" onClick={()=>setF({...f,from:s.from,to:s.to,amt:s.amt/100})}>Settle</button></span></div>):<div className="empty">You owe nobody.</div>}</div>
  <div className="card"><h3>Simplified settlement plan</h3>{sug.length?sug.map((s,i)=><div className="row" key={i}><span>{s.from} → {s.to}</span><span className="r">{fmt(s.amt,g.cur)} <button className="sm ghost" onClick={()=>setF({...f,from:s.from,to:s.to,amt:s.amt/100})}>Use</button></span></div>):<div className="empty">Everyone is settled up.</div>}
    <p className="mute" style={{fontSize:'.8rem'}}>Fewest transfers, with everyone’s final balance unchanged.</p></div></div>
  <div className="card" style={{marginTop:22,maxWidth:640}}><h3>Record a payment</h3><div className="two"><div><label htmlFor="sf">From</label><select id="sf" value={f.from} onChange={set('from')}>{g.members.map(m=><option key={m}>{m}</option>)}</select></div>
    <div><label htmlFor="st">To</label><select id="st" value={to} onChange={set('to')}>{g.members.map(m=><option key={m}>{m}</option>)}</select></div></div>
    <label htmlFor="sa">Amount ({g.cur})</label><input id="sa" type="number" min="0" step="0.01" value={f.amt} onChange={set('amt')}/>
    <label htmlFor="su">Receiver’s UPI ID (optional)</label><input id="su" value={f.upi} onChange={set('upi')} placeholder="name@bank"/>
    <div className="msg" role="alert">{msg}</div><button className="gold" onClick={upi}>Open UPI app</button> <button onClick={rec} disabled={busy}>{busy?'Saving...':'Mark as paid'}</button>
    <p className="mute" style={{fontSize:'.8rem'}}>Opening a UPI app does not prove money arrived. Record the payment, then the receiver confirms.</p></div>
  <h2 style={{margin:'28px 0 12px'}}>Waiting for confirmation</h2><div className="card">{pend.length?pend.map(s=><div className="row" key={s.id}><span>{s.from} paid {s.to}<br/><small className="mute">{s.date}</small></span>
    <span className="r">{fmt(s.amt,g.cur)} {s.to===user.name?<button className="sm" onClick={()=>conf(s.id)}>Confirm received</button>:<small className="mute">Waiting for {s.to}</small>}</span></div>):<div className="empty">No pending payments.</div>}</div></>}

export function Activity(){const {group:g}=useStore();const [q,setQ]=useState({who:'',cat:'',type:''})
  if(!g)return <div className="card empty">Create a group first.</div>
  const set=k=>e=>setQ({...q,[k]:e.target.value})
  let items=[...g.expenses.map(e=>({id:e.id,kind:'Expense',t:`${e.by} added ${e.title}`,sub:`${e.payer} paid · ${e.cat} · ${e.date}`,a:e.amt,p:[e.payer,e.by,...Object.keys(e.split)],cat:e.cat})),
    ...g.settles.map(s=>({id:s.id,kind:'Payment',t:`${s.from} paid ${s.to}`,sub:(s.status==='confirmed'?'Confirmed':'Waiting for confirmation')+' · '+s.date,a:s.amt,p:[s.from,s.to]}))].sort((a,b)=>b.id-a.id)
  items=items.filter(i=>(!q.who||i.p.includes(q.who))&&(!q.cat||i.cat===q.cat)&&(!q.type||i.kind===q.type))
  return <><h2>Activity</h2><div className="grid" style={{margin:'14px 0'}}>
    <div><label htmlFor="fw">Person</label><select id="fw" value={q.who} onChange={set('who')}><option value="">Everyone</option>{g.members.map(m=><option key={m}>{m}</option>)}</select></div>
    <div><label htmlFor="fc">Category</label><select id="fc" value={q.cat} onChange={set('cat')}><option value="">All</option>{CATS.map(c=><option key={c}>{c}</option>)}</select></div>
    <div><label htmlFor="ft">Type</label><select id="ft" value={q.type} onChange={set('type')}><option value="">Expenses and payments</option><option>Expense</option><option>Payment</option></select></div></div>
  <div className="card">{items.length?items.map(i=><div className="row" key={i.kind+i.id}><span>{i.t}<br/><small className="mute">{i.sub}</small></span><span className="r">{fmt(i.a,g.cur)}</span></div>):<div className="empty">Nothing matches. Add an expense or clear the filters.</div>}</div></>}
