import {NavLink,Outlet,Link,useNavigate} from 'react-router-dom'
import {useStore} from '../store.jsx'
const TABS=[['/dashboard','Dashboard'],['/groups','My groups'],['/add','Add expense'],['/balances','Balances & settle up'],['/activity','Activity'],['/reports','Reports'],['/notifications','Notifications'],['/settings','Profile']]
export default function Layout(){const {S,logout,setCurrentGroup,user,groups,group}=useStore(),nav=useNavigate()
  const unread=S.notes.filter(n=>!n.read).length
  return <div className="wrap"><header className="top"><Link className="logo" to="/dashboard">MyTurn</Link>
    <div className="mute" style={{display:'flex',gap:10,alignItems:'center'}}><span className="avatar" aria-hidden>{user.name[0].toUpperCase()}</span>{user.name}
      <button className="ghost sm" onClick={()=>{logout();nav('/')}}>Log out</button></div></header>
    <nav className="tabs" aria-label="Main">{TABS.map(([to,l])=><NavLink key={to} to={to} className={({isActive})=>isActive?'on':''}>{l}{to==='/notifications'&&unread>0&&<span className="badge">{unread}</span>}</NavLink>)}</nav>
    {group&&<div className="noprint" style={{marginBottom:16}}><label htmlFor="gs" style={{margin:'0 0 4px'}}>Current group</label>
      <select id="gs" value={group.id} onChange={e=>setCurrentGroup(+e.target.value)}>{groups.map(g=><option key={g.id} value={g.id}>{g.icon} {g.name}</option>)}</select></div>}
    <Outlet/></div>}
