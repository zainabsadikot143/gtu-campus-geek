import syllabus from '../server/semester5.js'
import { randomUUID } from 'node:crypto'
const base='https://hwemxbditkobdymbhtsh.supabase.co'
const stop=new Set('the a an what how why for is are and of on to in at my me about semester explain list from with give syllabus it'.split(' '))
const words=s=>[...new Set(s.toLowerCase().match(/[a-z0-9]+/g)||[])].filter(w=>!stop.has(w))
function search(q){
  const keys=words(q)
  const ranked=[]
  for(const [code,name,page,lines] of syllabus){
    const title=words(name+' '+code)
    const boost=keys.filter(x=>title.includes(x)).length
    lines.forEach((line,i)=>{
      const match=keys.filter(x=>words(line).includes(x)).length
      if(match || boost>=2) ranked.push({score:match*5+boost,code,name,page,text:lines.slice(Math.max(0,i-1),i+6).join('\n')})
    })
  }
  const seen=new Set()
  return ranked.sort((a,b)=>b.score-a.score).filter(x=>{
    if(seen.has(x.code+x.page))return false
    seen.add(x.code+x.page);return true
  }).slice(0,3)
}
async function answer(q,prior,subjects){
  if(/who are you|what can you do|introduce yourself/i.test(q))return ['I am GTU Campus Geek. I can list diploma subjects, find syllabus topics and save your conversations. Try “List IT semester 5 subjects” or “Explain virtualization”.',[]]
  if(/subjects?/i.test(q)&&/sem(?:ester)? *5|5th sem/i.test(q)&&/\bit\b|information technology/i.test(q)){
    const rows=await subjects('Information Technology','5')
    return ['IT • Semester 5\n'+rows.map(x=>'- '+x.subject_name+' ('+x.subject_code+')').join('\n'),['GTU subject catalogue']]
  }
  let hits=search(q)
  if(!hits.length && prior.length)hits=search(prior[0].question+' '+q)
  const labels=hits.map(x=>x.name+' · '+x.code+' · p. '+x.page)
  const notes=[
    [/\bvirtuali[sz]ation\b/i,'Virtualization lets one physical computer run multiple isolated virtual machines. A hypervisor allocates CPU time, memory and storage to each machine. For example, a college can run Linux and Windows labs on a single server.'],
    [/\bhypervisors?\b/i,'A hypervisor creates and manages virtual machines. Type 1 runs directly on hardware, such as VMware ESXi. Type 2 runs inside a host operating system, such as VirtualBox.'],
    [/\bblockchain\b/i,'A blockchain is a shared ledger of linked blocks. Each block includes the previous block’s hash, so changes to older records are detectable. Network participants verify updates using consensus rules.'],
    [/\bprompt engineering\b/i,'Prompt engineering means designing and testing instructions for an AI model. Specify the task, audience, constraints and output format. For example, ask for a three-point explanation of cloud storage for diploma students.']
  ]
  const note=notes.find(([pattern])=>pattern.test(q))?.[1]
  const sections=[]
  if(note)sections.push('Study note\n'+note)
  if(hits.length)sections.push('Syllabus search • IT Semester 5\n'+hits.slice(0,2).map((x,i)=>labels[i]+'\n'+x.text).join('\n\n'))
  return [sections.join('\n\n')||'No matching IT Semester 5 topics found. Try a subject name or open Subjects for the complete PDF catalogue.',labels.slice(0,2)]
}
export default async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store')
  const url=new URL(req.url,'https://local.invalid')
  const param=k=>url.searchParams.get(k)||''
  const route=param('route')
  const key=process.env.GTU_PUBLIC_CLIENT_KEY
  const auth=req.headers.authorization||''
  const headers={apikey:key,'Content-Type':'application/json'}
  if(auth.startsWith('Bearer ')&&auth!=='Bearer gtu-web')headers.Authorization=auth
  const fail=(status,message)=>res.status(status).json({success:false,message,detail:message})
  const input=req.body||{}
  if(!key)return fail(503,'Missing server configuration')
  try{
    if(route.startsWith('/auth/v1/')){
      const action=route.slice(9)
      if(!['POST token','POST signup','POST logout','GET user'].includes(req.method+' '+action))return fail(404,'Unsupported operation')
      let path=route
      if(action==='token'){
        if(!['password','refresh_token'].includes(param('grant_type')))return fail(400,'Invalid request')
        path+='?grant_type='+param('grant_type')
      }
      if(action==='signup'){
        path+='?redirect_to='+encodeURIComponent('https://gtu-campus-geek.vercel.app/')
      }
      const r=await fetch(base+path,{headers,method:req.method,body:req.method==='POST'?JSON.stringify(input):undefined,signal:AbortSignal.timeout(12000)})
      if(r.status===204)return res.status(204).end()
      return res.status(r.status).json(await r.json())
    }
    async function db(table,params,body){
      const r=await fetch(base+'/rest/v1/'+table+'?'+new URLSearchParams(params),{headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000)})
      if(!r.ok)throw new Error('Database request failed')
      return body?null:r.json()
    }
    async function subjects(branch,sem){
      const list=await db('subjects',{select:'*',order:'semester,subject_name',student_category:'eq.Common',...(sem?{semester:'eq.'+Number(sem)}:{})})
      return list.filter(x=>!branch||x.branch===branch||x.branch==='All Branches')
    }
    if(route==='/api/subjects'&&req.method==='GET'){
      const rows=await subjects(param('branch'),param('semester'))
      return res.json({success:true,count:rows.length,subjects:rows})
    }
    if(!headers.Authorization)return fail(401,'Please sign in')
    const check=await fetch(base+'/auth/v1/user',{headers,signal:AbortSignal.timeout(9000)})
    if(!check.ok)return fail(401,'Session expired. Please sign in again.')
    const {id}=await check.json()
    if(!id)return fail(401,'Please sign in')
    const filter={user_id:'eq.'+id,order:'created_at.asc'}
    if(route==='/api/conversations'&&req.method==='GET'){
      const rows=await db('chat_messages',{...filter,select:'conversation_id,question,created_at'})
      const list=new Map()
      for(const r of rows){
        const cid=r.conversation_id
        list.set(cid,{conversation_id:cid,title:list.get(cid)?.title||r.question.slice(0,50),last_updated:r.created_at})
      }
      return res.json({success:true,conversations:[...list.values()].sort((a,b)=>b.last_updated.localeCompare(a.last_updated))})
    }
    if(route.startsWith('/api/conversations/')&&req.method==='GET'){
      const cid=route.split('/').pop()
      if(!/^[a-f0-9-]{36}$/i.test(cid))return fail(400,'Invalid conversation')
      const messages=await db('chat_messages',{...filter,conversation_id:'eq.'+cid,select:'question,answer,sources,created_at'})
      return res.json({success:true,messages})
    }
    if(route!=='/api/ask'||req.method!=='POST')return fail(404,'Unknown route')
    const q=typeof input.question==='string'?input.question.trim():''
    const cid=input.conversation_id||randomUUID()
    if(!q||q.length>4000||!/^[a-f0-9-]{36}$/i.test(cid))return fail(400,'Check question and conversation')
    const prior=input.conversation_id?await db('chat_messages',{...filter,conversation_id:'eq.'+cid,select:'question,answer',order:'created_at.desc',limit:3}):[]
    const [reply,sources]=await answer(q,prior,subjects)
    await db('chat_messages',{},{user_id:id,conversation_id:cid,question:q,answer:reply,sources:sources.join(', ')})
    return res.json({success:true,answer:reply,sources,conversation_id:cid})
  }catch{return fail(502,'Could not reach the academic service. Please retry.')}
}
