import {mkdirSync,readFileSync,writeFileSync,statSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {Inbox} from './inbox'
import {History} from './history'
import {SlackAPI,SocketFeed} from './protocol'
import {manifest} from '../template/manifest'

export const name='dsh-worka-slack-public'
export const inject=['worka']
export const title='Slack（通用标准版 Socket Mode）'
type Channel={id:string,name:string,is_im?:boolean,user?:string}
type Settings={channels:string[],catalog:Channel[],self:string,team:string,selfDM:string}
type Session={feed:SocketFeed,history:History,box:Inbox,monitor:ReturnType<typeof setInterval>,error:string}

export async function apply(ctx:any,api=new SlackAPI()){
 const host=ctx.worka
 const sessions=new Map<string,Session>()
 let closed=false
 let serial=Promise.resolve()
 async function stop(id:string){
   const session=sessions.get(id)
   if(!session)return
   sessions.delete(id)
   clearInterval(session.monitor)
   session.feed.stop()
   await session.history.stop()
 }
 async function allowed(id:string){
   const n=await host.app.core.getNote(id)
   return !closed&&n?.value.name===title&&!n.value.archived&&!n.value.followingPaused&&await host.app.core.desktopRunnable(n.value.desktopId)
 }
 async function invoke(method:string,p:any,caller:any){
   const id=caller.noteId
   const ownerCheck=caller.kind==='agent'&&caller.controlNoteId===id&&['snapshot','demoSnapshot','demoHandle','demoSelect','demoFollow','diagnose'].includes(method)
   if(!id||(!ownerCheck&&caller.kind!=='user')||!await allowed(id))throw Error('请在已启用的 Slack 便笺中操作')
   const dir=join(host.dataRoot,'providers',name,encodeURIComponent(id))
   mkdirSync(dir,{recursive:true,mode:0o700})
   const path=join(dir,'credentials.json')
   const prefs=join(dir,'settings.json')
   let cfg:Settings={channels:[],catalog:[],self:'',team:'',selfDM:''}
   try{cfg=JSON.parse(readFileSync(prefs,'utf8'))}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
   const save=()=>{writeFileSync(prefs+'.tmp',JSON.stringify(cfg),{mode:0o600});renameSync(prefs+'.tmp',prefs)}
   const credentials=async()=>{
     let tokens:Record<string,string>={}
     try{
       if(statSync(path).mode&0o077)throw Error('本机旧配置权限过宽，请联系管理员修复')
       tokens=JSON.parse(readFileSync(path,'utf8'))
     }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
     for(const kind of ['xapp','xoxb','xoxp']){
       const ref='worka.slack-public.'+kind
       if(host.credentials&&(await host.credentials.describe(ref))?.configured)tokens[kind]=await host.credentials.resolve(ref)
     }
     return tokens
   }
   if(method==='setup')return {ready:true}
   const demo=['demoSnapshot','demoSelect','demoHandle','demoFollow'].includes(method)
   const demoPrefs=join(dir,'demo-selection.json')
   if(demo){
     cfg={catalog:[{id:'C-release',name:'release'},{id:'C-support',name:'support'}],channels:['C-release'],self:'U-demo',selfDM:'D-self',team:'demo'}
     try{cfg.channels=JSON.parse(readFileSync(demoPrefs,'utf8'))}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
   }
   const box=demo?new Inbox(join(dir,'demo-inbox.json')):sessions.get(id)?.box??new Inbox(join(dir,'inbox.json'))
   if(demo&&!Object.keys(box.state.threads).length){
     for(const [channel,ts,user,text,thread_ts] of [
       ['C-release','1','林岚','支付回归发现重试可能重复扣款，请发布前复核。','1'],
       ['C-release','2','周扬','已复现，影响移动端重试流程。','1'],
       ['D-customer','3','许宁','客户希望周四前收到迁移计划。','3'],
       ['D-self','4','U-demo','复盘备忘：整理周一发布的时间线。','4'],
       ['C-support','5','苏乔','<@U-demo> 请确认工单 812 是否合入修复。','5'],
       ['C-support','6','陈晨','周末值班交接清单已更新。','6']
     ])box.ingest({channel,ts,user,text,thread_ts},cfg.self,['C-release','C-support'],cfg.selfDM)
     box.state.threads['C-support/6'].route='skip';box.state.threads['C-support/6'].read=true;box.save()
   }
   if(method==='demoFollow'){
     if(p.id!=='C-release/1')throw Error('请选择发布回归演示线程')
     const received=Object.keys(box.state.threads['C-release/1'].items).length-2
     const updates=['新增复核结果：修复已合入，等待回归。','QA 已验证弱网重试，未出现第二笔扣款。','发布负责人已确认，可以安排灰度。']
     box.ingest({channel:'C-release',ts:'8.'+String(received).padStart(6,'0'),user:'周扬',text:updates[received]??'第 '+(received+1)+' 次复核：交易流水一致。',thread_ts:'1'},cfg.self,cfg.channels,cfg.selfDM)
   }
   const sources=()=>[...new Set([...cfg.channels,...cfg.catalog.filter(c=>c.is_im).map(c=>c.id)])]
   if(method==='pause')await stop(id)
   if(method==='diagnose'){
     const tokens=await credentials(),results=[]
     for(const kind of ['xapp','xoxb','xoxp'] as const){
       if(p.group==='app'&&kind!=='xapp'||p.group==='read'&&kind==='xapp')continue
       if(!tokens[kind]){results.push({kind,error:'not_configured'});continue}
       try{
         const scopes=kind==='xapp'?['connections:write']:manifest.oauth_config.scopes[kind==='xoxb'?'bot':'user']
         const result=await api.diagnose(kind,tokens[kind]||'',scopes)
         results.push({kind,...result})
       }catch(e){results.push({kind,error:e instanceof Error?e.message:'诊断失败'})}
     }
     return {results}
   }
   if(method==='catalog'){
     const tokens=await credentials(),token=tokens.xoxp||tokens.xoxb
     const identity=await api.call('auth.test',token)
     if(cfg.team&&(cfg.team!==identity.data.team_id||cfg.self!==identity.data.user_id))throw Error('此便笺已绑定其他 Slack 身份')
     const catalog:Channel[]=[]
     let cursor=''
     do{
       const {data}=await api.call('conversations.list',token,{types:'public_channel,private_channel,im',exclude_archived:'true',limit:'200',cursor})
       for(const c of data.channels)catalog.push({id:c.id,name:c.name||c.user||c.id,is_im:c.is_im,user:c.user})
       cursor=data.response_metadata?.next_cursor||''
     }while(cursor)
     cfg={...cfg,catalog,self:identity.data.user_id,team:identity.data.team_id,selfDM:catalog.find(c=>c.is_im&&c.user===identity.data.user_id)?.id||''}
     save()
   }
   if(method==='demoSelect'){
     if(!Array.isArray(p.channels)||p.channels.some((c:string)=>!cfg.catalog.some(v=>v.id===c)))throw Error('请选择演示频道')
     cfg.channels=[...new Set<string>(p.channels)];writeFileSync(demoPrefs,JSON.stringify(cfg.channels),{mode:0o600})
   }
   if(method==='select'){
     if(!Array.isArray(p.channels)||p.channels.some((c:string)=>!cfg.catalog.some(v=>v.id===c&&!v.is_im)))throw Error('请选择有效频道')
     await stop(id);cfg.channels=[...new Set<string>(p.channels)];save()
     box.state.queue=box.state.queue.filter(c=>sources().includes(c.split('/')[0]));box.save()
   }
   if(method==='start'){
     if(!cfg.self)throw Error('请先读取频道和身份')
     const tokens=await credentials()
     if(!sessions.has(id)){
       const history=new History(api,tokens.xoxp||tokens.xoxb,box,cfg.self,cfg.selfDM)
       const session:Session={box,history,error:'',feed:new SocketFeed(api,tokens.xapp,payload=>{
         if(payload?.team_id&&payload.team_id!==cfg.team)return
         if(payload?.event)box.ingest(payload.event,cfg.self,cfg.channels,cfg.selfDM)
       },()=>{void history.refresh(sources()).catch(e=>{session.error=String(e)})}),
       monitor:setInterval(()=>{void allowed(id).then(ok=>{if(!ok)return stop(id)}).catch(()=>stop(id))},200)}
       sessions.set(id,session);session.feed.start()
     }
   }
   if(method==='refresh'){
     const session=sessions.get(id)
     if(!session)throw Error('请先启动收件')
     await session.history.refresh(sources())
   }
   if(method==='handle'||method==='demoHandle'){
     const thread=box.state.threads[p.id]
     if(!thread||!['read','dispatch','context','skip'].includes(p.route))throw Error('无效线程或操作')
     const fingerprint=thread.fingerprint
     if(p.route==='dispatch'||p.route==='context'){
       if(p.route==='context'&&!thread.target)throw Error('请先将该线程交办到待办')
       const n=await host.app.core.getNote(id)
       const links=await host.app.skillConnections.list(n.value.desktopId)
       const targets=new Set<string>(links.filter((l:any)=>!l.archived&&l.nodeIds.includes(id)).flatMap((l:any)=>l.nodes.filter((n:any)=>n.name==='待办').map((n:any)=>n.noteId)))
       if(targets.size!==1)throw Error('请将此便笺连线到唯一的待办便笺')
       const target=[...targets][0]
       if(thread.target&&thread.target.noteId!==target)throw Error('原待办连线已变更')
       if(!thread.target||thread.routedFingerprint!==fingerprint){
         const sourceId=createHash('sha256').update(JSON.stringify([id,cfg.team,p.id])).digest('hex')
         const items=Object.values(thread.items).sort((a,b)=>a.ts.localeCompare(b.ts))
         const marker='[Slack '+fingerprint+']'
         let description='',headline=(demo?'【演示】':'')+items[0].text.slice(0,88)
         if(thread.target){
           const result=await host.app.dispatch('note.query',{noteId:target,name:'items',input:{itemId:thread.target.itemId}},caller)
           const previous=(result?.data??result)?.item
           if(!previous)throw Error('原待办读取失败')
           description=previous.description||'';headline=previous.title
         }
         const delta=items.filter(item=>thread.sent?.[item.ts]!==item.text)
         if(!description.includes(marker))description=[description,marker,...delta.map(i=>i.user+' · '+i.text)].filter(Boolean).join('\n')
         const receipt=await host.app.dispatch('action.invoke',{noteId:target,action:'upsertExternalItem',requestId:'slack-'+sourceId+'-'+fingerprint,input:{title:headline,description,source:{kind:demo?'slack-demo':'slack',itemId:sourceId,taskKey:sourceId,label:'Slack'}}},caller)
         if(!receipt?.itemId||(thread.target&&thread.target.itemId!==receipt.itemId))throw Error('原需求写入未获确认')
         thread.target={itemId:receipt.itemId,noteId:target};thread.sent=Object.fromEntries(items.map(i=>[i.ts,i.text]));thread.routedFingerprint=fingerprint
       }
     }
     if(p.route!=='read')thread.route=p.route
     thread.read=thread.fingerprint===fingerprint;box.save()
   }
   const threads=Object.entries(box.state.threads).map(([id,t])=>{
     const channel=id.split('/')[0],items=Object.values(t.items).sort((a,b)=>a.ts.localeCompare(b.ts))
     return {id,channel,kind:channel===cfg.selfDM?'Self-DM':channel.startsWith('D')?'DM':items.some(i=>i.text.includes('<@'+cfg.self+'>'))?'@提及':'重点频道',text:items[0].text,updates:items.slice(1).map(i=>i.text),read:t.read,route:t.route||'',target:t.target,canAppend:!!t.target&&t.fingerprint!==t.routedFingerprint}
   })
   return {threads,catalog:cfg.catalog,selected:cfg.channels,running:sessions.has(id),retryAt:box.state.retryAt,error:sessions.get(id)?.error||''}
 }
 const close=async()=>{closed=true;await Promise.all([...sessions.keys()].map(stop));await serial;await Promise.all([...sessions.keys()].map(stop))}
 const dispose=await host.register('slack-public',{invoke:(method:string,input:any,caller:any)=>{
   const job=serial.then(()=>invoke(method,input,caller));serial=job.then(()=>{},()=>{});return job
 },beginClose:close,close})
 ctx.effect(()=>dispose,'Slack Socket Mode')
}
