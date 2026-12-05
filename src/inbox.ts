import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,renameSync} from 'node:fs'
type Item={ts:string;text:string;user:string}
type Thread={items:Record<string,Item>;read:boolean;fingerprint:string;route?:string;routedFingerprint?:string;target?:{itemId:string,noteId:string};sent?:Record<string,string>}
export class Inbox {
  state={threads:{} as Record<string,Thread>,queue:[] as string[],retryAt:0,cursors:{} as Record<string,string>,pages:{} as Record<string,{cursor:string,latest:string}>}
  constructor(private path:string){try{this.state=JSON.parse(readFileSync(path,'utf8'));this.state.pages??={}}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}}
  save(){writeFileSync(this.path+'.tmp',JSON.stringify(this.state),{mode:0o600});renameSync(this.path+'.tmp',this.path)}
  ingest(event:any,self:string,selected:string[],selfDM:string){
    const m=event.subtype==='message_changed'?event.message:event
    const channel=event.channel
    if(!m?.ts||!channel||typeof m.text!=='string')return
    if(m.user===self&&channel!==selfDM)return
    const key=channel+'/'+(m.thread_ts||m.ts)
    if(!this.state.threads[key]&&!channel.startsWith('D')&&!selected.includes(channel)&&!m.text.includes('<@'+self+'>'))return
    const thread=this.state.threads[key]??={items:{},read:false,fingerprint:''}
    thread.items[m.ts]={ts:m.ts,text:m.text,user:m.user}
    const ordered=Object.values(thread.items).sort((a,b)=>a.ts.localeCompare(b.ts))
    const fp=createHash('sha256').update(JSON.stringify([key,ordered])).digest('hex')
    if(fp!==thread.fingerprint){thread.read=false;thread.fingerprint=fp;this.save()}
  }
}
