import {Routes,Route,Navigate} from 'react-router-dom'
import {useStore} from './store.jsx'
import Landing from './pages/Landing.jsx'
import Auth from './pages/Auth.jsx'
import Layout from './pages/Layout.jsx'
import {Dashboard,Groups,CreateGroup} from './pages/Dashboard.jsx'
import {GroupPage,AddExpense,JoinGroup} from './pages/Group.jsx'
import {Balances,Activity} from './pages/Money.jsx'
import {Reports,Settings,Notifications} from './pages/Account.jsx'

export default function App(){const {user,ready}=useStore()
  if(!ready)return <div className="wrap" style={{maxWidth:460,marginTop:48}}><div className="card empty">Loading MyTurn...</div></div>
  const P=({el})=>user?el:<Navigate to="/login" replace/>
  return <Routes>
    <Route path="/" element={<Landing/>}/>
    <Route path="/login" element={user?<Navigate to="/dashboard" replace/>:<Auth mode="login"/>}/>
    <Route path="/signup" element={user?<Navigate to="/dashboard" replace/>:<Auth mode="signup"/>}/>
    <Route path="/forgot" element={<Auth mode="forgot"/>}/>
    <Route path="/join/:id" element={<JoinGroup/>}/>
    <Route element={<P el={<Layout/>}/>}>
      <Route path="/dashboard" element={<Dashboard/>}/><Route path="/groups" element={<Groups/>}/>
      <Route path="/groups/new" element={<CreateGroup/>}/><Route path="/group" element={<GroupPage/>}/>
      <Route path="/add" element={<AddExpense/>}/><Route path="/balances" element={<Balances/>}/>
      <Route path="/activity" element={<Activity/>}/><Route path="/reports" element={<Reports/>}/>
      <Route path="/notifications" element={<Notifications/>}/><Route path="/settings" element={<Settings/>}/>
    </Route>
    <Route path="*" element={<Navigate to="/" replace/>}/>
  </Routes>}
