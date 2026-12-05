import {test,expect,afterEach} from 'bun:test'
import {SlackAPI,SocketFeed,SlackError} from '../src/protocol'
import {Inbox} from '../src/inbox'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const dirs:string[]=[]
const servers:any[]=[]
afterEach(()=>{for(const s of servers.splice(0))s.stop(true);for(const d of dirs.splice(0))rmSync(d,{recursive:true,force:true})})
function mock(handler:(r:Request)=>Response){const s=Bun.serve({hostname:'127.0.0.1',port:0,fetch:handler});servers.push(s);return new SlackAPI(s.url.href)}
for(const kind of ['xapp','xoxb','xoxp'] as const)test(kind+' 分项诊断',async()=>{
 let path='',auth=''
 const api=mock(r=>{path=new URL(r.url).pathname;auth=r.headers.get('authorization')!;return Response.json({ok:true,user_id:'U'},{headers:{'x-oauth-scopes':'im:read'}})})
 const result=await api.diagnose(kind,kind+'-demo',kind==='xapp'?['connections:write']:['im:read','im:history'])
 expect(path).toBe(kind==='xapp'?'/apps.connections.open':'/auth.test')
 expect(auth).toBe('Bearer '+kind+'-demo')
 expect(result.missing).toEqual(kind==='xapp'?[]:['im:history'])
})
test('429 转换为绝对冷却时间',async()=>{const api=mock(()=>new Response(null,{status:429,headers:{'Retry-After':'10'}}));const start=Date.now();const error=await api.call('conversations.history','demo').catch(e=>e);expect(error).toBeInstanceOf(SlackError);expect(error.retryAt).toBeGreaterThanOrEqual(start+10000)})
test('Thread、自聊、编辑及重放',()=>{const d=mkdtempSync(join(tmpdir(),'slack-'));dirs.push(d);const box=new Inbox(join(d,'state'));const add=(m:any)=>box.ingest(m,'U',['C1'],'D1')
 add({channel:'C1',ts:'1',user:'A',text:'root'});add({channel:'C1',ts:'2',thread_ts:'1',user:'A',text:'reply'})
 const thread=box.state.threads['C1/1'];expect(Object.keys(thread.items)).toHaveLength(2);thread.read=true
 add({channel:'C1',ts:'2',thread_ts:'1',user:'A',text:'reply'});expect(thread.read).toBe(true)
 add({channel:'C1',subtype:'message_changed',message:{ts:'2',thread_ts:'1',user:'A',text:'edited'}});expect(thread.read).toBe(false)
 add({channel:'D1',ts:'3',user:'U',text:'memo'});expect(box.state.threads['D1/3']).toBeDefined()
})
test('ack、refresh_requested 及停止重连',async()=>{
 let opened=0,acked=false,delivered=0
 const server=Bun.serve({hostname:'127.0.0.1',port:0,fetch(r,s){if(new URL(r.url).pathname==='/ws'&&s.upgrade(r))return;return Response.json({ok:true,url:'ws://127.0.0.1:'+s.port+'/ws'})},websocket:{open(ws){opened++;if(opened===1)ws.send(JSON.stringify({envelope_id:'E',payload:{}}))},message(ws,raw){acked=JSON.parse(String(raw)).envelope_id==='E';ws.send(JSON.stringify({type:'disconnect',reason:'refresh_requested'}))}}})
 servers.push(server);const feed=new SocketFeed(new SlackAPI(server.url.href),'demo',()=>{delivered++},()=>{})
 try{feed.start();await Bun.sleep(700);expect([opened,acked,delivered]).toEqual([2,true,1])}finally{feed.stop()}
 await Bun.sleep(400);expect(opened).toBe(2)
})
import {History} from '../src/history'
test('冷却期间手动刷新、重启仍保留 FIFO',async()=>{
 const d=mkdtempSync(join(tmpdir(),'slack-'));dirs.push(d);const path=join(d,'state');let hits=0
 const api=mock(()=>{hits++;return new Response(null,{status:429,headers:{'Retry-After':'10'}})})
 const first=new History(api,'demo',new Inbox(path),'U','D');await first.refresh(['A','B']);await first.refresh(['B']);await first.stop()
 const box=new Inbox(path);const resumed=new History(api,'demo',box,'U','D')
 try{await resumed.refresh(['C']);expect(hits).toBe(1);expect(box.state.queue).toEqual(['A','B','C'])}finally{await resumed.stop()}
})
