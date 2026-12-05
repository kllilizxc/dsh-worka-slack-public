import {Button} from '@/components/ui/button'
import {Checkbox} from '@/components/ui/checkbox'
import {Textarea} from '@/components/ui/textarea'
import {useEffect,useState} from 'react'
import {useNote} from '@realiz3r/worka-react'
import {manifest} from './manifest'

const row='flex min-w-0 flex-wrap items-center gap-2'
const panel='min-w-0 space-y-2 rounded-lg border p-3'
const modes:Record<string,string>={snapshot:'demoSnapshot',handle:'demoHandle',select:'demoSelect',follow:'demoFollow'}
const labels:Record<string,string>={dispatch:'已交办',context:'已追加',skip:'已跳过'}
function diagnosis(r:any){
 if(r.error==='not_configured')return r.kind==='xoxp'?'未填写。需要个人视角的私信和自聊时再添加。':'未填写。打开安全配置，保存对应令牌后重新检查。'
 if(r.error==='wrong_token_type')return '类型不匹配，请选择以 '+r.kind+'- 开头的令牌。'
 if(r.error==='missing_scope'||r.missing?.length)return '缺少权限'+(r.missing?.length?'：'+r.missing.join('、'):'')+'。补充授权并重新安装应用后再检查。'
 if(r.error)return ['invalid_auth','token_revoked'].includes(r.error)?'授权无效或已撤销，请在 Slack 重新生成令牌。':'无法完成检查，请确认网络正常并重试。'
 return '已通过'
}
export default function Live({demo}:{demo:boolean}){
 const note=useNote<typeof import('./actions')>()
 const [data,setData]=useState<any>({threads:[],catalog:[],selected:[]})
 const [checks,setChecks]=useState<Record<string,string>>({})
 const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[filter,setFilter]=useState('全部')
 const [copied,setCopied]=useState(false)
 async function run(method:string,input:any={}){
   setBusy(true)
   try{
     const value:any=await note.actions.connection({method:demo?modes[method]:method,...input} as any)
     if(value.problem){setMessage(value.problem);return}
     if(value.results){setChecks(prev=>({...prev,...Object.fromEntries(value.results.map((r:any)=>[r.kind,diagnosis(r)]))}));setMessage('');return}
     setData(value)
     if(method!=='snapshot')setMessage(value.error?'同步暂时失败，请检查授权后重试。':method==='handle'&&input.route==='context'?'新回复已追加到原待办。':method==='handle'&&input.route==='dispatch'?'已创建关联待办。':'')
   }catch{setMessage('暂时无法读取收件，请检查后台后重试。')}finally{setBusy(false)}
 }
 useEffect(()=>{void run('snapshot')},[])
 useEffect(()=>{if(!data.running||busy)return;const t=setTimeout(()=>void run('snapshot'),3000);return()=>clearTimeout(t)},[data,busy])
 const button=(label:string,act:()=>void,disabled=false)=><Button size="sm" variant="outline" disabled={busy||disabled} onClick={act}>{label}</Button>
 const channels=<fieldset className={row} disabled={busy}><legend>重点频道</legend>{data.catalog.filter((c:any)=>!c.is_im).map((c:any)=><label key={c.id} className="inline-flex max-w-full items-center gap-1 break-all"><Checkbox checked={data.selected.includes(c.id)} onCheckedChange={checked=>run('select',{channels:checked===true?[...data.selected,c.id]:data.selected.filter((v:string)=>v!==c.id)})}/> #{c.name}</label>)}</fieldset>
 const secure=()=>{void note.bindings.openSetup().catch(()=>setMessage('请从便笺设置打开安全配置，填写对应令牌。'))}
 return <section className="min-w-0 space-y-3 break-words">{demo?<><h2>演示收件</h2><p>交办会创建带有【演示】标记的待办。</p>{channels}</>:<>
 <h2 className="text-lg font-semibold">连接体检</h2>
 <section className={panel}><h3 className="font-semibold">1 · 连接 Slack 应用</h3><p>在 Slack 的 Basic Information → App-Level Tokens 创建应用令牌（xapp），勾选 connections:write，用于接收实时消息。</p>
 <details><summary>首次创建应用？展开应用清单</summary><Textarea className="w-full min-w-0" aria-label="应用 Manifest" readOnly value={JSON.stringify(manifest,null,2)} onFocus={e=>e.target.select()}/>{button(copied?'已复制':'复制 Manifest',()=>{void navigator.clipboard.writeText(JSON.stringify(manifest,null,2)).then(()=>setCopied(true)).catch(()=>setMessage('请选中上方清单并复制。'))})}</details>
 <div className={row}>{button('填写安全凭据',secure)}{button('检查应用连接',()=>run('diagnose',{group:'app'}))}</div><p aria-live="polite">xapp · {checks.xapp||'待检查'}</p></section>
 <section className={panel}><h3 className="font-semibold">2 · 检查读取权限</h3><p>在 OAuth &amp; Permissions 安装应用，复制机器人令牌（xoxb）。如需读取个人可见的私信和自聊，可添加用户令牌（xoxp）。</p><div className={row}>{button('管理读取凭据',secure)}{button('检查读取权限',()=>run('diagnose',{group:'read'}))}</div>{['xoxb','xoxp'].map(k=><p key={k} aria-live="polite">{k} · {checks[k]||'待检查'}</p>)}</section>
 <section className={panel}><h3 className="font-semibold">3 · 选择频道并开始收件</h3><p>读取可见频道，勾选需要关注的频道后启动收件。修改选择后请重新启动。</p>{button('读取频道',()=>run('catalog'))}{channels}<div className={row}>{button('启动收件',()=>run('start'),data.running)}{data.running&&button('暂停',()=>run('pause'))}{data.running&&button('立即补齐',()=>run('refresh'))}</div><p>{data.running?'正在收件':'尚未启动'} {data.retryAt>Date.now()?'· 冷却至 '+new Date(data.retryAt).toLocaleTimeString():''}</p></section></>}
 {message&&<p role="status">{message}</p>}
 <div aria-label="收件过滤" className={row}>{['全部','未读','DM','Self-DM','@提及','重点频道'].map(k=><Button key={k} variant={filter===k?'default':'outline'} size="sm" onClick={()=>setFilter(k)}>{k}</Button>)}</div>
 {!data.threads.length&&<p>{demo?'正在读取演示会话…':'尚无本机消息。完成配置后，新消息会出现在这里。'}</p>}
 {data.threads.filter((t:any)=>(t.kind!=='重点频道'||data.selected.includes(t.channel))&&(filter==='全部'||filter===t.kind||(filter==='未读'&&!t.read))).map((t:any)=><article key={t.id} className={panel}><small className="text-xs">{t.kind} · {t.read?'已读':'未读'} {labels[t.route]}</small><p>{t.text}</p>{t.updates.map((u:string,i:number)=><p key={i} className="border-l-2 pl-2">{u}</p>)}<div className={row}>{!t.read&&button('标为已读',()=>run('handle',{id:t.id,route:'read'}))}{!t.target&&button('交办',()=>run('handle',{id:t.id,route:'dispatch'}))}{t.target&&button(t.canAppend?'追加到原需求':'已同步到原需求',()=>run('handle',{id:t.id,route:'context'}),!t.canAppend)}{!t.target&&button('跳过',()=>run('handle',{id:t.id,route:'skip'}))}{demo&&t.id==='C-release/1'&&button('加入演示回复',()=>run('follow',{id:t.id}))}{t.target&&<a className="underline" href={'/notes/'+t.target.noteId+'/'}>查看待办</a>}</div></article>)}</section>
}
