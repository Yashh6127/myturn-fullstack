import {useState} from 'react'
import {Link} from 'react-router-dom'
import {useStore,equal,fmt} from '../store.jsx'
const NAMES=['You','Rahul','Aman','Jay']
export default function Landing(){const {user}=useStore()
  const [amt,setAmt]=useState(2000),[on,setOn]=useState([1,1,1,1])
  const who=NAMES.filter((_,i)=>on[i]),sh=who.length?equal(Math.round(amt*100),who):{}
  return <>
  <div className="strip">Split trips, flat bills &amp; dinners. <mark>Settle up on UPI</mark></div>
  <div className="wrap">
  <header className="top"><Link className="logo" to="/">MyTurn</Link>
    <div>{user?<Link className="btn" to="/dashboard">Open dashboard</Link>:<><Link className="btn ghost" to="/login">Log in</Link> <Link className="btn" to="/signup">Get started</Link></>}</div></header>
  <section className="hero"><div><h1>Pay your turn.<br/>Skip the maths.</h1>
    <p className="lead">MyTurn splits trip, flat and dinner expenses across your group, shows who owes whom, and helps you settle up through any UPI app.</p>
    <Link className="btn gold" to="/signup">Get started free</Link> <a className="btn ghost" href="#how" onClick={e=>{e.preventDefault();document.getElementById('how').scrollIntoView({behavior:'smooth'})}}>See how it works</a></div>
    <div className="demo"><h3>Try a split</h3><label htmlFor="da">Dinner paid by you (₹)</label>
      <input id="da" type="number" min="0" value={amt} onChange={e=>setAmt(+e.target.value||0)}/>
      <div className="chips">{NAMES.map((n,i)=><button key={n} className={'chip '+(on[i]?'on':'')} aria-pressed={!!on[i]} onClick={()=>setOn(o=>o.map((v,j)=>j===i?+!v:v))}>{n}</button>)}</div>
      <div className="mute">{who.length?'Each person’s share':'Pick at least one person'}</div><div className="big">{who.length?fmt(sh[who[0]]):'–'}</div></div></section>
  <section id="how"><h2>From dinner bill to zero balance</h2><div className="steps">
    <div><h3>1. Make a group</h3><p>Name it “Goa Trip 2026” and add your friends.</p></div>
    <div><h3>2. Add expenses</h3><p>Say who paid and who shared it. Split equally, by amount, percentage or shares.</p></div>
    <div><h3>3. Settle up</h3><p>Pay with UPI or cash, record it, and the receiver confirms.</p></div></div></section>
  <section><h2>Built for Indian groups</h2><div className="feat">
    <div><h3>Fewer payments</h3><p>Debt simplification cuts a web of dues to the fewest transfers.</p></div>
    <div><h3>UPI hand-off</h3><p>Opens your own UPI app with the amount filled in. You confirm the money arrived.</p></div>
    <div><h3>WhatsApp ready</h3><p>Share summaries and nudge friends who still owe.</p></div>
    <div><h3>Uneven splits</h3><p>Petrol for three, hotel for five. Each expense has its own people.</p></div></div></section>
  <div className="cta"><h2>Next trip, nobody keeps score in their head.</h2><Link className="btn gold" to="/signup">Create your first group</Link></div>
  <footer>MyTurn records payments. It never moves money itself.</footer></div></>}
