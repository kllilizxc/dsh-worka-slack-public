import {test,expect} from 'bun:test'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {apply,title} from '../src/index'
import {SlackAPI} from '../src/protocol'
async function until(check:()=>boolean){for(let i=0;i<100;i++){if(check())return;await Bun.sleep(20)}throw Error('等待模拟事件超时')}
async function fixture(){
 const root=mkdtempSync(join(tmpdir(),'worka-slack-host-'))
 const flags={name:title,desktopId:'desktop',archived:false,followingPaused:false}
 let provider:any,ws:any,connections=0,closes=0,reads=0,acks=0,writes=0,todo:any
 const server=Bun.serve({hostname:'127.0.0.1',port:0,fetch(r,s){
   const method=new URL(r.url).pathname.slice(1)
   if(method==='socket'&&s.upgrade(r))return
   if(method==='auth.test')return Response.json({ok:true,team_id:'T',user_id:'U'})
   if(method==='conversations.list')return Response.json({ok:true,channels:[{id:'C',name:'release'},{id:'D',is_im:true,user:'U'}]})
   if(method==='apps.connections.open')return Response.json({ok:true,url:'ws://127.0.0.1:'+s.port+'/socket'})
   if(method==='conversations.history'){reads++;return new Response(null,{status:429,headers:{'Retry-After':'1'}})}
   return new Response(null,{status:404})
 },websocket:{open(w){ws=w;connections++;w.send(JSON.stringify({type:'hello'}))},message(){acks++},close(){closes++}}})
 const host={credentials:{describe:async()=>({configured:true}),resolve:async(ref:string)=>ref.split('.').pop()+'-demo'},dataRoot:root,register:async(_:string,p:any)=>{provider=p;return p.close},app:{
   core:{getNote:async()=>({value:flags}),desktopRunnable:async()=>true},
   skillConnections:{list:async()=>[{nodeIds:['owner','todo'],nodes:[{name:'待办',noteId:'todo'}]}]},
   dispatch:async(method:string,p:any)=>{
     if(method==='note.query')return {item:todo}
     expect(p.action).toBe('upsertExternalItem');writes++;todo=p.input;return {itemId:'task'}
   }
 }}
 const call=(method:string,p={})=>provider.invoke(method,p,{kind:'user',noteId:'owner'})
 const cleanup=async()=>{await provider?.close();server.stop(true);rmSync(root,{recursive:true,force:true})}
 try{
   await apply({worka:host,effect(){}},new SlackAPI(server.url.href))
   expect(await call('setup')).toEqual({ready:true})
   await call('catalog');await call('select',{channels:['C']});await call('start')
   await until(()=>reads===1&&connections===1)
   return {call,flags,cleanup,provider,stats:()=>({closes,connections,reads,writes,todo}),send:async(ts:string,text:string)=>{
     const before=acks;ws.send(JSON.stringify({envelope_id:ts,payload:{team_id:'T',event:{channel:'C',ts,thread_ts:'1',text,user:'A'}}}))
     await until(()=>acks>before)
   }}
 }catch(e){await cleanup();throw e}
}
for(const mode of ['followingPaused','archived','uninstall'] as const)test(mode+' 关闭 socket 并终止冷却消费者',async()=>{
 const f=await fixture()
 try{
   if(mode==='uninstall')await f.provider.beginClose()
   else f.flags[mode]=true
   await until(()=>f.stats().closes===1);await Bun.sleep(1100)
   expect(f.stats().reads).toBe(1);expect(f.stats().connections).toBe(1)
 }finally{await f.cleanup()}
})
test('配置、频道、实时收件与原待办的幂等追加',async()=>{
 const f=await fixture()
 try{
   await f.send('1','初始需求')
   const handle=(route:string)=>f.call('handle',{id:'C/1',route})
   await handle('skip');expect(f.stats().writes).toBe(0)
   await handle('dispatch');expect(f.stats().writes).toBe(1)
   await f.send('2','补充信息');await handle('context');await handle('context')
   const {threads}=await f.call('snapshot')
   expect(threads[0].target.itemId).toBe('task');expect(threads[0].read).toBe(true)
   expect(f.stats().writes).toBe(2);expect(f.stats().todo.description).toContain('初始需求');expect(f.stats().todo.description).toContain('补充信息')
 }finally{await f.cleanup()}
})
