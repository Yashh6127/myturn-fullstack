import {createContext,useCallback,useContext,useEffect,useState} from 'react'
import {apiRequest,getToken,setToken} from './api.js'

const emptyState={user:null,groups:[],notes:[],cur:null}
const Ctx=createContext()
export const useStore=()=>useContext(Ctx)

export function Provider({children}){
  const [state,setState]=useState(emptyState)
  const [ready,setReady]=useState(false)

  const applyServerState=useCallback(data=>{
    if(!data)return
    if(data.token)setToken(data.token)
    setState({
      user:data.user??null,
      groups:Array.isArray(data.groups)?data.groups:[],
      notes:Array.isArray(data.notes)?data.notes:[],
      cur:data.cur??null,
    })
  },[])

  const refreshState=useCallback(async()=>{
    const data=await apiRequest('/api/state')
    applyServerState(data)
    return data
  },[applyServerState])

  useEffect(()=>{
    let active=true
    async function init(){
      if(!getToken()){
        if(active)setReady(true)
        return
      }
      try{
        const data=await apiRequest('/api/state')
        if(active)applyServerState(data)
      }catch(err){
        if(err.status===401)setToken(null)
        if(active)setState(emptyState)
      }finally{
        if(active)setReady(true)
      }
    }
    init()
    return()=>{active=false}
  },[applyServerState])

  const login=async({email,password})=>{
    const data=await apiRequest('/api/auth/login',{method:'POST',body:{email,password},auth:false})
    applyServerState(data)
    return data
  }

  const signup=async({name,email,password})=>{
    const data=await apiRequest('/api/auth/signup',{method:'POST',body:{name,email,password},auth:false})
    applyServerState(data)
    return data
  }

  const forgotPassword=async({email,password})=>{
    return apiRequest('/api/auth/forgot',{method:'POST',body:{email,password},auth:false})
  }

  const logout=()=>{
    setToken(null)
    setState(emptyState)
  }

  const setCurrentGroup=async groupId=>{
    setState(prev=>({...prev,cur:groupId}))
    await apiRequest('/api/account/current-group',{method:'PUT',body:{groupId}})
  }

  const createGroup=async payload=>{
    const data=await apiRequest('/api/groups',{method:'POST',body:payload})
    applyServerState(data)
    return data.group
  }

  const renameGroup=async(groupId,name)=>{
    const data=await apiRequest(`/api/groups/${groupId}`,{method:'PATCH',body:{name}})
    applyServerState(data)
  }

  const deleteGroup=async groupId=>{
    const data=await apiRequest(`/api/groups/${groupId}`,{method:'DELETE'})
    applyServerState(data)
  }

  const addMember=async(groupId,name)=>{
    const data=await apiRequest(`/api/groups/${groupId}/members`,{method:'POST',body:{name}})
    applyServerState(data)
  }

  const joinGroup=async groupId=>{
    const data=await apiRequest(`/api/groups/${groupId}/join`,{method:'POST'})
    applyServerState(data)
  }

  const fetchInvite=async groupId=>{
    return apiRequest(`/api/groups/${groupId}/invite`,{auth:false})
  }

  const addExpense=async(groupId,payload)=>{
    const data=await apiRequest(`/api/groups/${groupId}/expenses`,{method:'POST',body:payload})
    applyServerState(data)
  }

  const deleteExpense=async(groupId,expenseId)=>{
    const data=await apiRequest(`/api/groups/${groupId}/expenses/${expenseId}`,{method:'DELETE'})
    applyServerState(data)
  }

  const recordSettle=async(groupId,payload)=>{
    const data=await apiRequest(`/api/groups/${groupId}/settles`,{method:'POST',body:payload})
    applyServerState(data)
  }

  const confirmSettle=async(groupId,settleId)=>{
    const data=await apiRequest(`/api/groups/${groupId}/settles/${settleId}/confirm`,{method:'PATCH'})
    applyServerState(data)
  }

  const markNotificationsRead=async()=>{
    const data=await apiRequest('/api/notifications/read-all',{method:'POST'})
    applyServerState(data)
  }

  const updateProfile=async payload=>{
    const data=await apiRequest('/api/account/profile',{method:'PATCH',body:payload})
    applyServerState(data)
  }

  const changePassword=async(currentPassword,newPassword)=>{
    return apiRequest('/api/account/password',{method:'PATCH',body:{currentPassword,newPassword}})
  }

  const deleteAccount=async()=>{
    await apiRequest('/api/account',{method:'DELETE'})
    logout()
  }

  const user=state.user
  const groups=state.groups
  const group=groups.find(g=>g.id===state.cur)||groups[0]||null
  const S={users:user?[user]:[],session:user?.email||null,groups,notes:state.notes,cur:state.cur}

  return <Ctx.Provider value={{
    S,
    user,
    groups,
    group,
    ready,
    refreshState,
    login,
    signup,
    forgotPassword,
    logout,
    setCurrentGroup,
    createGroup,
    renameGroup,
    deleteGroup,
    addMember,
    joinGroup,
    fetchInvite,
    addExpense,
    deleteExpense,
    recordSettle,
    confirmSettle,
    markNotificationsRead,
    updateProfile,
    changePassword,
    deleteAccount,
  }}>{children}</Ctx.Provider>
}

export const uid=()=>Date.now()+Math.floor(Math.random()*1e3)
export const today=()=>new Date().toISOString().slice(0,10)
export const fmt=(p,s='₹')=>s+(Math.abs(p)/100).toLocaleString('en-IN',{minimumFractionDigits:p%100?2:0,maximumFractionDigits:2})

export function equal(a,names){const n=names.length,b=Math.floor(a/n),r=a%n,o={};names.forEach((m,i)=>o[m]=b+(i<r?1:0));return o}
export function net(g){const n={};g.members.forEach(m=>n[m]=0)
  g.expenses.forEach(e=>{n[e.payer]=(n[e.payer]||0)+e.amt;for(const m in e.split)n[m]=(n[m]||0)-e.split[m]})
  g.settles.filter(s=>s.status==='confirmed').forEach(s=>{n[s.from]+=s.amt;n[s.to]-=s.amt});return n}
// Debt simplification: fewest transfers, everyone's final balance unchanged
export function simplify(n){const c=[],d=[];for(const m in n){if(n[m]>0)c.push([m,n[m]]);else if(n[m]<0)d.push([m,-n[m]])}
  c.sort((a,b)=>b[1]-a[1]);d.sort((a,b)=>b[1]-a[1]);const out=[];let i=0,j=0
  while(i<c.length&&j<d.length){const x=Math.min(c[i][1],d[j][1]);out.push({from:d[j][0],to:c[i][0],amt:x});c[i][1]-=x;d[j][1]-=x;if(!c[i][1])i++;if(!d[j][1])j++}return out}
export const CATS=['Food','Travel','Stay','Tickets','Other']
export const wa=t=>'https://wa.me/?text='+encodeURIComponent(t)
