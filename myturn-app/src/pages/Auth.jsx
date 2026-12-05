import {useState} from 'react'
import {Link,useNavigate,useSearchParams} from 'react-router-dom'
import {useStore} from '../store.jsx'

export default function Auth({mode}){const {login,signup,forgotPassword}=useStore(),nav=useNavigate(),[params]=useSearchParams()
  const [f,setF]=useState({name:'',email:'',pw:''}),[msg,setMsg]=useState(''),[ok,setOk]=useState(false),[busy,setBusy]=useState(false)
  const set=k=>e=>setF({...f,[k]:e.target.value})
  const email=f.email.trim().toLowerCase()
  const nextPath=params.get('next')||'/dashboard'

  async function submit(){if(busy)return
    setOk(false);setMsg('')
    if(!/^\S+@\S+\.\S+$/.test(email))return setMsg('Enter a valid email address.')
    if(mode==='forgot'){
      if(f.pw.length<6)return setMsg('Choose a new password of at least 6 characters.')
      setBusy(true)
      try{
        const res=await forgotPassword({email,password:f.pw})
        setOk(true);setMsg(res.message||'Password changed. You can log in now.')
      }catch(err){setMsg(err.message)}finally{setBusy(false)}
      return
    }
    if(f.pw.length<6)return setMsg('Password must be at least 6 characters.')
    if(mode==='signup'&&!f.name.trim())return setMsg('Enter your name.')

    setBusy(true)
    try{
      if(mode==='signup'){
        await signup({name:f.name.trim(),email,password:f.pw})
      }else{
        await login({email,password:f.pw})
      }
      nav(nextPath.startsWith('/')?nextPath:'/dashboard')
    }catch(err){
      setMsg(err.message)
    }finally{
      setBusy(false)
    }
  }

  const T={login:'Log in',signup:'Create account',forgot:'Reset password'}[mode]
  const q=params.get('next')?`?next=${encodeURIComponent(params.get('next'))}`:''
  return <div className="wrap" style={{maxWidth:460}}><header className="top"><Link className="logo" to="/">MyTurn</Link></header>
  <div className="card"><h2>{T}</h2>
    {mode==='signup'&&<><label htmlFor="n">Name</label><input id="n" value={f.name} onChange={set('name')} autoComplete="name"/></>}
    <label htmlFor="e">Email</label><input id="e" type="email" value={f.email} onChange={set('email')} autoComplete="email"/>
    <label htmlFor="p">{mode==='forgot'?'New password':'Password'}</label><input id="p" type="password" value={f.pw} onChange={set('pw')} onKeyDown={e=>e.key==='Enter'&&submit()}/>
    <div className={'msg '+(ok?'ok':'')} role="alert" style={ok?{color:'var(--get)'}:null}>{msg}</div>
    <button onClick={submit} disabled={busy}>{busy?'Please wait...':T}</button>
    <p className="mute">{mode==='login'&&<><Link to="/forgot">Forgot password?</Link> · <Link to={'/signup'+q}>New here? Sign up</Link></>}{mode==='signup'&&<>Have an account? <Link to={'/login'+q}>Log in</Link></>}{mode==='forgot'&&<Link to="/login">Back to log in</Link>}</p>
    <p className="mute" style={{fontSize:'.8rem'}}>Accounts and groups are synced securely with the MyTurn backend.</p></div></div>}
